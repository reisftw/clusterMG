import { useEffect, useRef, useState } from "react";
import { subscribeRealtimeTopics } from "../../../services/realtimeEvents";
import { getApiBaseUrl } from "../../../services/vpsApiClient";
import { logger } from "../../../utils/logger";

const VPS_PUBLIC_DASHBOARD_PATH = "/public/dashboard";
const STATIC_DATA_UPDATED_EVENT = "static-data-updated";
const STATIC_DATA_VERSION_KEY = "static-data-version";

let cache = null;
let pendingRequest = null;
let cacheGeneration = 0;

function getVersionToken() {
	if (typeof window === "undefined") return "initial";
	return window.localStorage.getItem(STATIC_DATA_VERSION_KEY) || "initial";
}

function buildVpsDashboardUrl() {
	const version = encodeURIComponent(getVersionToken());
	return `${getApiBaseUrl()}${VPS_PUBLIC_DASHBOARD_PATH}?v=${version}`;
}

export function invalidateDashboardDataCache(versionToken = null) {
	cache = null;
	pendingRequest = null;
	cacheGeneration += 1;

	if (typeof window === "undefined") return;

	const nextVersion = versionToken || new Date().toISOString();
	window.localStorage.setItem(STATIC_DATA_VERSION_KEY, nextVersion);
	window.dispatchEvent(
		new CustomEvent(STATIC_DATA_UPDATED_EVENT, {
			detail: { version: nextVersion },
		}),
	);
}

async function fetchDataJSON({ force = false } = {}) {
	const generationAtStart = cacheGeneration;
	if (!force && cache) return cache;
	if (pendingRequest) return pendingRequest;

	pendingRequest = Promise.resolve()
		.then(() => fetch(buildVpsDashboardUrl(), {
				cache: "no-store",
			}).then((res) => {
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
				return res.json();
			}))
		.then((json) => {
			if (generationAtStart !== cacheGeneration) {
				return fetchDataJSON();
			}
			cache = json;
			return json;
		})
		.catch((err) => {
			if (generationAtStart !== cacheGeneration) return fetchDataJSON();
			throw err;
		})
		.finally(() => {
			if (generationAtStart === cacheGeneration) pendingRequest = null;
		});

	return pendingRequest;
}

export function useDashboardData(options = {}) {
	const enabled = options.enabled !== false;
	const refreshIntervalMs = Math.max(0, Number(options.refreshIntervalMs || 0));
	const refreshKey = options.refreshKey || "";
	const [data, setData] = useState(cache);
	const [loading, setLoading] = useState(enabled && !cache);
	const [error, setError] = useState(null);
	const mounted = useRef(true);

	useEffect(() => {
		if (!enabled) {
			return undefined;
		}
		mounted.current = true;
		let refreshTimer = null;
		let refreshInterval = null;

		const loadData = (force = false, { silent = false } = {}) => {
			if (!force && cache) return;

			if (!silent) setLoading(true);
			setError(null);

			fetchDataJSON({ force })
				.then((json) => {
					if (!mounted.current) return;
					setData(json);
					setLoading(false);
				})
				.catch((err) => {
					if (!mounted.current) return;
					logger.error("[useDashboardData] Erro:", err);
					setError(err.message || "Erro ao carregar dados");
					setLoading(false);
				});
		};

		loadData(Boolean(refreshKey), { silent: Boolean(refreshKey) });
		if (cache && !refreshKey) {
			refreshTimer = window.setTimeout(() => {
				loadData(true, { silent: true });
			}, 750);
		}
		if (refreshIntervalMs > 0) {
			refreshInterval = window.setInterval(() => {
				loadData(true, { silent: true });
			}, refreshIntervalMs);
		}

		const handleStaticDataUpdated = () => {
			loadData(true, { silent: true });
		};

		window.addEventListener(STATIC_DATA_UPDATED_EVENT, handleStaticDataUpdated);
		const unsubscribeRealtime = subscribeRealtimeTopics(
			["dashboard", "metas", "mapa", "match", "acompanhamento"],
			(event) => {
				invalidateDashboardDataCache(
					event?.emittedAt || new Date().toISOString(),
				);
			},
			{ debounceMs: 250, public: true },
		);

		return () => {
			mounted.current = false;
			if (refreshTimer) window.clearTimeout(refreshTimer);
			if (refreshInterval) window.clearInterval(refreshInterval);
			unsubscribeRealtime();
			window.removeEventListener(
				STATIC_DATA_UPDATED_EVENT,
				handleStaticDataUpdated,
			);
		};
	}, [enabled, refreshIntervalMs, refreshKey]);

	return { data, loading: enabled ? loading : false, error };
}
