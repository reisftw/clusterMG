const SW_VERSION = "v42-static-isolation";
const CACHE_NAME = `retiradas-pwa-${SW_VERSION}`;
const EXCLUDED_APP_PREFIXES = ["/adm", "/liliane"];
const APP_SHELL = [
	"/manifest.webmanifest",
	"/terceiros.webmanifest",
	"/brand/revo/revo_app_icon_192px.png",
	"/brand/revo/revo_app_icon_512px.png",
	"/brand/revo/revo_app_maskable_512.png",
	"/brand/revo/revo_logo_horizontal_light.svg",
	"/brand/revo/revo_logo_horizontal_dark.svg",
	"/brand/revo/revo_simbolo.svg",
	"/brand/revo/favicon_64.png",
	"/melz-logo.webp",
	"/retorninho-loader.webp",
	"/retorninho-grinch.webp",
	"/retorninho-maintenance-20261024.webp",
];

function reportSwEvent(eventType, details = {}, path = "") {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 3000);
	return fetch("/api/maintenance/service-worker/events", {
		method: "POST",
		headers: { "content-type": "application/json" },
		signal: controller.signal,
		body: JSON.stringify({
			eventType,
			version: SW_VERSION,
			path,
			details,
		}),
	})
		.catch(() => null)
		.finally(() => clearTimeout(timer));
}

function parsePushPayload(event) {
	if (!event?.data) return {};

	try {
		return event.data.json() || {};
	} catch {
		try {
			return {
				notification: {
					title: "REVO",
					body: event.data.text(),
				},
			};
		} catch {
			return {};
		}
	}
}

function mayStore(response) {
	return response?.status === 200 && response.type === "basic" && !response.redirected &&
		!response.headers.get("content-type")?.includes("text/html") &&
		!/(?:no-store|private|no-cache)/i.test(response.headers.get("cache-control") || "");
}

self.addEventListener("install", (event) => {
	event.waitUntil(
		caches.open(CACHE_NAME).then(async (cache) => {
			const results = await Promise.allSettled(
				APP_SHELL.map(async (path) => {
					const response = await fetch(path, { credentials: "omit" });
					if (!mayStore(response)) throw new Error("Static asset not cacheable");
					await cache.put(path, response);
				}),
			);
			const failedPaths = results
				.map((result, index) => result.status === "rejected" ? APP_SHELL[index] : null)
				.filter(Boolean);
			if (failedPaths.length) {
				await reportSwEvent("INSTALL_FAILURE", { failedPaths });
			}
			await reportSwEvent("INSTALLED", {
				cacheName: CACHE_NAME,
				cached: APP_SHELL.length - failedPaths.length,
				failed: failedPaths.length,
			});
		}),
	);
});

self.addEventListener("message", (event) => {
	if (event.origin !== self.location.origin) return;
	if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		Promise.all([
		caches
			.keys()
			.then((keys) =>
				Promise.all(
					keys
						.filter((key) => key.startsWith("retiradas-pwa-") && key !== CACHE_NAME)
						.map((key) => caches.delete(key)),
				)
				.catch((error) => {
					reportSwEvent("ACTIVATION_FAILURE", {
						message: String(error?.message || error || "Falha de ativacao"),
					});
					throw error;
				}),
			),
		reportSwEvent("ACTIVATED", { cacheName: CACHE_NAME }),
		self.clients.claim(),
		]),
	);
});

function fetchNavigation(request) {
	return fetch(request, { cache: "no-store" }).catch((error) => {
		reportSwEvent(
			"NAVIGATION_FAILURE",
			{ message: String(error?.message || error || "Falha de rede") },
			new URL(request.url).pathname,
		);
		return (
			new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8">
				<meta name="viewport" content="width=device-width,initial-scale=1">
				<title>Sem conexão | REVO</title>
				<style>body{margin:0;background:#f4f7fb;color:#102b49;font:16px/1.5 system-ui}
				main{max-width:28rem;margin:15vh auto;padding:24px}b{color:#1456dc}
				a{display:inline-block;background:#1456dc;color:white;font-weight:600;
				text-decoration:none;padding:12px 18px;border-radius:8px}</style>
				<main><b>REVO</b><h1>Sem conexão</h1>
				<p>Verifique sua conexão para acessar os dados atualizados.</p>
				<a href="">Tentar novamente</a></main></html>`, {
				status: 503,
				headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store",
					"content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'" },
			})
		);
	});
}

function fetchAndCacheAsset(request) {
	return fetch(request).then((response) => {
		if (!mayStore(response)) return response;

		const copy = response.clone();
		caches
			.open(CACHE_NAME)
			.then((cache) => cache.put(request, copy))
			.catch(() => {});
		return response;
	});
}

function fetchSameOriginAsset(request) {
	const url = new URL(request.url);
	if (url.pathname.startsWith("/assets/")) {
		return fetchAndCacheAsset(request).catch(async (error) => {
			const cached = await caches.match(request, { cacheName: CACHE_NAME });
			if (cached) {
				reportSwEvent(
					"NETWORK_FALLBACK",
					{ message: String(error?.message || error || "Falha de rede") },
					url.pathname,
				);
				return cached;
			}
			reportSwEvent(
				"CACHE_FAILURE",
				{ message: String(error?.message || error || "Falha de cache") },
				url.pathname,
			);
			return Response.error();
		});
	}

	return caches
		.match(request, { cacheName: CACHE_NAME })
		.then(
			(cached) =>
				cached || fetchAndCacheAsset(request).catch((error) => {
					reportSwEvent("CACHE_FAILURE", { message: String(error?.message || error || "Falha de cache") }, url.pathname);
					return Response.error();
				}),
		);
}

function handleGetRequest(event) {
	const { request } = event;
	const url = new URL(request.url);
	const isSameOrigin = url.origin === self.location.origin;

	if (isSameOrigin && (url.pathname === "/api" || url.pathname.startsWith("/api/"))) return;
	if (request.headers.has("authorization")) return;
	if (
		isSameOrigin &&
		EXCLUDED_APP_PREFIXES.some(
			(prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`),
		)
	) return;
	if (request.mode === "navigate") {
		event.respondWith(fetchNavigation(request));
	} else if (
		isSameOrigin &&
		(url.pathname.startsWith("/assets/") || APP_SHELL.includes(url.pathname))
	) {
		event.respondWith(fetchSameOriginAsset(request));
	}
}

self.addEventListener("fetch", (event) => {
	if (event.request.method === "GET") {
		handleGetRequest(event);
	}
});

self.addEventListener("push", (event) => {
	const payload = parsePushPayload(event);
	const notification =
		payload?.notification || payload?.data?.notification || {};
	const data = payload?.data || {};
	const title =
		notification.title || data.title || "Atualização no REVO";
	const body =
		notification.body || data.body || "Novos dados estao disponiveis.";
	const icon = notification.icon || data.icon || "/brand/revo/revo_app_icon_192px.png";
	const badge = notification.badge || data.badge || "/brand/revo/favicon_64.png";
	const route = data.route || payload?.fcmOptions?.link || "/painel";

	event.waitUntil(
		self.registration.showNotification(title, {
			body,
			icon,
			badge,
			data: {
				route,
				notificationId: data.notificationId || payload.notificationId || "",
			},
		}),
	);
});

self.addEventListener("notificationclick", (event) => {
	event.notification.close();

	const route = event.notification?.data?.route || "/painel";
	const notificationId = event.notification?.data?.notificationId || "";
	const targetUrl = new URL(route, self.location.origin).href;

	event.waitUntil(
		Promise.all([
			notificationId
				? fetch("/api/push/events/open", {
					method: "POST",
					credentials: "include",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ notificationId, channel: "PUSH" }),
				}).catch(() => null)
				: Promise.resolve(null),
			self.clients
			.matchAll({ type: "window", includeUncontrolled: true })
			.then((clients) => {
				for (const client of clients) {
					if ("focus" in client) {
						client.navigate(targetUrl);
						return client.focus();
					}
				}

				if (self.clients.openWindow) {
					return self.clients.openWindow(targetUrl);
				}

				return undefined;
			}),
		]),
	);
});
