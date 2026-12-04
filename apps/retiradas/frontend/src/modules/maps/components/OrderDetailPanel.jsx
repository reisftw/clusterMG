import { Clock3, ExternalLink, MapPin, MessageCircle, Navigation, PackagePlus, PackageSearch, Route, ShieldCheck, TriangleAlert, UserRound, X } from "lucide-react";
import { useEffect, useState } from "react";
import { buscarClientePatrimonial } from "../../equipamentos/services/equipamentosService";
import { formatMapClientLabel } from "../utils/pointLabels";

function formatDistance(value) {
	const meters = Number(value || 0);
	return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1).replace(".", ",")} km`;
}

function formatDuration(value) {
	const minutes = Math.max(1, Math.round(Number(value || 0) / 60));
	return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function requestLabel(item, submitting) {
	if (submitting) return "Enviando...";
	return item.requiresBackoffice ? "Acionar Backoffice" : "Solicitar esta O.S.";
}

function detailKicker(item) {
	if (item?.assignedToCurrentUser) return "Minha retirada";
	return item?.requestable ? "OS disponivel" : "OS de outro tecnico";
}

function DetailActions({ item, navigateUrl, onAddRoute, onRequest, submitting, setSubmitting, setMessage }) {
	async function requestOrder() {
		setSubmitting(true);
		setMessage("");
		try {
			await onRequest(item.id);
			setMessage(item.requiresBackoffice
				? "Backoffice acionado para analisar a transferência desta O.S."
				: "Solicitação enviada para análise do Backoffice.");
		} catch (error) {
			setMessage(error.message);
		} finally {
			setSubmitting(false);
		}
	}
	if (item.assignedToCurrentUser) return <><a className="maps-v2-secondary-button" href={navigateUrl} target="_blank" rel="noreferrer"><Navigation size={17} /> Abrir rota <ExternalLink size={14} /></a><button type="button" className="maps-v2-primary-button" disabled={!item.locationAvailable} onClick={() => onAddRoute(item.id)}><Route size={17} /> Adicionar ao roteiro</button></>;
	if (item.requestable || item.backofficeActionable) return <button type="button" className={item.requiresBackoffice ? "maps-v2-secondary-button" : "maps-v2-primary-button"} disabled={submitting} onClick={requestOrder}><PackagePlus size={17} /> {requestLabel(item, submitting)}</button>;
	if (navigateUrl !== "#") return <a className="maps-v2-secondary-button" href={navigateUrl} target="_blank" rel="noreferrer"><Navigation size={17} /> Ver no mapa <ExternalLink size={14} /></a>;
	return null;
}

function DetailContent({ item, navigation, navigationLoading, patrimony, patrimonyIdentifier, visitConfirmed, navigateUrl, onAddRoute, onRequest, submitting, setSubmitting, message, setMessage }) {
	return <div className="maps-v2-detail-content">
		<h3>{formatMapClientLabel(item)}</h3><p><MapPin size={16} /> {item.address}</p>
		<div className="maps-v2-detail-grid"><div><span>Tipo</span><strong>{item.type}</strong></div><div><span>Status</span><strong>{item.status}</strong></div><div><span>Codigo do cliente</span><strong>{item.clientCode || "-"}</strong></div><div><span>Empresa</span><strong>{item.company || "-"}</strong></div><div><span>Regional</span><strong>{item.regional || "-"}</strong></div></div>
		{patrimony ? <div className="maps-v2-visit-evidence is-confirmed"><PackageSearch size={19} /><div><strong>Patrimônio associado</strong><span>{patrimony.summary.equipment} equipamento(s) · {new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(patrimony.summary.currentValue || 0)}</span><small>{[...new Set((patrimony.items || []).map((equipment) => equipment.technology))].join(" · ")} · <a href={`/estoque/equipamentos/cliente/${encodeURIComponent(patrimonyIdentifier)}`}>abrir ficha patrimonial</a></small></div></div> : null}
		{navigationLoading ? <div className="maps-v2-navigation-summary"><Navigation size={18} /><span>Calculando o melhor caminho...</span></div> : null}
		{navigation ? <div className="maps-v2-navigation-summary"><Navigation size={19} /><div><strong>{formatDistance(navigation.distanceMeters)}</strong><span>distancia pela rota</span></div><div><strong>{formatDuration(navigation.durationSeconds)}</strong><span>tempo estimado</span></div></div> : null}
		{item.visitEvidence ? <div className={`maps-v2-visit-evidence${visitConfirmed ? " is-confirmed" : ""}`}>{visitConfirmed ? <ShieldCheck size={19} /> : <TriangleAlert size={19} />}<div><strong>Evidencia de visita</strong><span>{item.visitEvidence.label}</span>{item.visitEvidence.latest ? <small><Clock3 size={13} /> {new Date(item.visitEvidence.latest.lastSeenAt).toLocaleString("pt-BR")} · aproximacao de {Math.round(item.visitEvidence.latest.distanceMeters)} m</small> : null}</div></div> : null}
		{item.requiresBackoffice ? <div className="maps-v2-privacy-note"><UserRound size={18} /><span>Esta O.S. não está com o técnico FILA. Acione o Backoffice para solicitar a transferência.</span></div> : null}
		{!item.assignedToCurrentUser && item.technician && !item.requestable ? <div className="maps-v2-privacy-note"><UserRound size={18} /><span>OS em atendimento por {item.technician}.</span></div> : null}
		{!item.locationAvailable ? <div className="maps-v2-privacy-note"><MapPin size={18} /><span>Esta oportunidade esta disponivel, mas a localizacao ainda esta sendo processada.</span></div> : null}
		<div className="maps-v2-detail-actions">{item.whatsappUrl ? <a className="maps-v2-secondary-button" href={item.whatsappUrl} target="_blank" rel="noreferrer"><MessageCircle size={17} /> Falar no WhatsApp <ExternalLink size={14} /></a> : null}<DetailActions {...{ item, navigateUrl, onAddRoute, onRequest, submitting, setSubmitting, setMessage }} /></div>
		{message ? <p className="maps-v2-feedback">{message}</p> : null}
	</div>;
}

export default function OrderDetailPanel({ item, loading, navigation, navigationLoading, onClose, onRequest, onAddRoute }) {
	const [submitting, setSubmitting] = useState(false);
	const [message, setMessage] = useState("");
	const [patrimony, setPatrimony] = useState(null);
	const patrimonyIdentifier = item?.clientId || item?.clientCode;
	useEffect(() => {
		if (!patrimonyIdentifier) return undefined;
		let active = true;
		buscarClientePatrimonial(patrimonyIdentifier)
			.then((result) => { if (active) setPatrimony(result); })
			.catch(() => { if (active) setPatrimony(null); });
		return () => { active = false; };
	}, [patrimonyIdentifier]);

	if (!item && !loading) return null;
	const destination = `${item?.latitude},${item?.longitude}`;
	const navigateUrl = item?.locationAvailable
		? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`
		: "#";
	const visitConfirmed = ["RESPONSIBLE_VISITED", "RESCHEDULE_CONFIRMED_VISIT"].includes(item?.visitEvidence?.status);

	return (
		<aside className="maps-v2-detail-panel" aria-label="Detalhes da retirada">
			<header>
				<div>
					<span className={`maps-v2-detail-kicker is-${item?.category || "loading"}`}>
						{detailKicker(item)}
					</span>
					<h2>{item?.orderNumber || "Carregando..."}</h2>
				</div>
				<button type="button" className="maps-v2-icon-button" onClick={onClose} aria-label="Fechar detalhes"><X size={19} /></button>
			</header>
			{loading ? <div className="maps-v2-panel-loading">Consultando autorizacoes...</div> : (
				<DetailContent {...{ item, navigation, navigationLoading, patrimony, patrimonyIdentifier, visitConfirmed, navigateUrl, onAddRoute, onRequest, submitting, setSubmitting, message, setMessage }} />
			)}
		</aside>
	);
}
