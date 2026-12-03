import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster";
import "leaflet.markercluster/dist/MarkerCluster.css";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";
import { MapPinned, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import Spinner from "../../../components/ui/Spinner";
import { buscarAtivosPatrimoniais } from "../services/equipamentosService";

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("pt-BR");

function valid(item) {
	const latitude = Number(item.latitude); const longitude = Number(item.longitude);
	return Number.isFinite(latitude) && Number.isFinite(longitude) && latitude >= -34 && latitude <= 6 && longitude >= -74 && longitude <= -33;
}

export default function PatrimonioMapPage() {
	const container = useRef(null); const map = useRef(null); const layer = useRef(null);
	const [mapReady, setMapReady] = useState(false);
	const [filters, setFilters] = useState({ technology: "", category: "", regional: "", city: "", page: 1, pageSize: 1000, withCoordinates: true });
	const [data, setData] = useState(null); const [error, setError] = useState("");
	const pageReady = Boolean(data || error);
	const load = useCallback(async () => { try { setData(await buscarAtivosPatrimoniais(filters)); setError(""); } catch (failure) { setError(failure?.message || "Não foi possível carregar o mapa patrimonial."); } }, [filters]);
	useEffect(() => { const timer = setTimeout(() => void load(), 0); return () => clearTimeout(timer); }, [load]);
	useEffect(() => {
		if (!container.current || map.current) return;
		map.current = L.map(container.current, { preferCanvas: true }).setView([-18.8, -44.1], 6);
		L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "&copy; OpenStreetMap" }).addTo(map.current);
		layer.current = L.markerClusterGroup({ chunkedLoading: true, maxClusterRadius: 55 }).addTo(map.current);
		map.current.invalidateSize();
		const frame = requestAnimationFrame(() => setMapReady(true));
		return () => { cancelAnimationFrame(frame); map.current?.remove(); map.current = null; layer.current = null; };
	}, [pageReady]);
	useEffect(() => {
		if (!mapReady || !layer.current) return;
		layer.current.clearLayers();
		const points = (data?.items || []).filter(valid);
		for (const item of points) {
			const marker = L.circleMarker([Number(item.latitude), Number(item.longitude)], { radius: 7, color: item.technology === "AX" ? "#2563eb" : item.technology === "AC" ? "#059669" : "#f97316", fillOpacity: .85, weight: 2 });
			marker.bindPopup(`<strong>${item.client_name || "Cliente"}</strong><br>${item.model_name}<br>${item.technology} · ${item.category}<br>${item.city || "Cidade não informada"}<br><strong>${money.format(Number(item.current_value) || 0)}</strong>`);
			layer.current.addLayer(marker);
		}
		if (points.length) map.current?.fitBounds(layer.current.getBounds(), { padding: [30, 30], maxZoom: 13 });
	}, [data, mapReady]);
	if (!data && !error) return <Spinner fullScreen />;
	return <div className="space-y-4"><header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-widest text-blue-600">Patrimônio</p><h1 className="mt-1 flex items-center gap-2 text-2xl font-bold"><MapPinned className="text-blue-600" /> Mapa patrimonial</h1><p className="text-sm text-gray-500">Equipamentos com coordenadas válidas, agrupados para navegação segura.</p></div><button className="inline-flex items-center gap-2 rounded-lg border bg-white px-4 py-2 font-semibold" onClick={load}><RefreshCw size={16} /> Atualizar</button></header><section className="grid gap-3 rounded-lg border bg-white p-4 sm:grid-cols-4"><select className="input-field" value={filters.technology} onChange={(e)=>setFilters({...filters,technology:e.target.value,page:1})}><option value="">Todas tecnologias</option><option>AX</option><option>AC</option><option>FAST</option><option value="NAO_IDENTIFICADO">Não identificada</option></select><select className="input-field" value={filters.category} onChange={(e)=>setFilters({...filters,category:e.target.value,page:1})}><option value="">Todas categorias</option><option>ONT</option><option>ONU</option><option>ROTEADOR</option></select><input className="input-field" placeholder="Regional" value={filters.regional} onChange={(e)=>setFilters({...filters,regional:e.target.value,page:1})}/><input className="input-field" placeholder="Cidade" value={filters.city} onChange={(e)=>setFilters({...filters,city:e.target.value,page:1})}/></section>{error&&<p className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">{error}</p>}<section className="overflow-hidden rounded-lg border bg-white"><div className="border-b px-4 py-3 text-sm text-gray-600">{integer.format(data?.pagination?.total || 0)} equipamento(s) elegível(is) · {(data?.items || []).filter(valid).length} ponto(s) nesta carga</div><div ref={container} className="h-[min(68vh,760px)] min-h-[480px] w-full" /></section></div>;
}
