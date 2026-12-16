import { useState } from "react";
import { History, RotateCw } from "lucide-react";
import { rotuloStatusAgendamento, STATUS_ENVIO_REGIONAL } from "../constants";

const reasons = [
	"Regional não retornou", "Regional não encaminhou ao técnico", "Regional sem disponibilidade",
	"Técnico não compareceu", "Cliente ausente", "Cliente solicitou reagendamento",
	"Cliente não localizado", "Endereço incorreto", "Problema operacional", "Retirada não realizada",
];

export function MotivosRegionais() {
	return reasons.map(reason => <option key={reason}>{reason}</option>);
}

export function Justificativa({ item, target, resend, saving, error, onSave }) {
	const [reason, setReason] = useState("");
	const [detail, setDetail] = useState("");
	const choices = {
		[STATUS_ENVIO_REGIONAL]: "Encaminhamento à regional confirmado",
		Multa: "Tentativas esgotadas",
		Concluido: "Retirada confirmada",
		Entregue: "Equipamento já entregue",
		Cancelado: "Cancelamento solicitado pelo cliente",
		"Aguardando cliente": "Contato realizado",
	};
	return <form className="space-y-4" onSubmit={event => {
		event.preventDefault();
		if (saving || !reason || (reason === "Outros" && !detail.trim())) return;
		onSave([reason,detail.trim()].filter(Boolean).join(" · "));
	}}>
		<div className="rounded-lg bg-blue-50 p-3 text-sm text-blue-950">
			<strong>{item.cliente_nome || item.codigo_cliente} · O.S. {item.os || "não informada"}</strong>
			<p>{item.regional || "Sem regional"} · {item.cidade}</p>
			<p className="mt-2 font-bold">{resend ? "Registrar novo encaminhamento já realizado" : rotuloStatusAgendamento(item.status)+" → "+rotuloStatusAgendamento(target)}</p>
		</div>
		<label className="block text-sm font-semibold">
			<span className="block">Motivo obrigatório</span>
			<select required value={reason} onChange={e=>setReason(e.target.value)} className="mt-1 w-full rounded-lg border p-3">
				<option value="">Selecione o motivo</option>
				{!resend && choices[target] && <option>{choices[target]}</option>}
				<MotivosRegionais/><option>Outros</option>
			</select>
		</label>
		<label className="block text-sm font-semibold">
			<span className="block">{reason === "Outros" ? "Observação obrigatória" : "Observação"}</span>
			<textarea className="mt-1 w-full rounded-lg border p-3" rows={3} maxLength={900} required={reason==="Outros"} value={detail} onChange={e=>setDetail(e.target.value)}/>
		</label>
		{error && <p role="alert" className="text-sm text-red-700">{error}</p>}
		<button type="submit" className="btn-primary w-full" disabled={saving || !reason || (reason==="Outros" && !detail.trim())}>{resend ? "Confirmar reenvio realizado" : "Confirmar alteração"}</button>
	</form>;
}

export function Tentativas({ item, onHistory, onResend, formatDateTime }) {
	const n=Number(item.envios_regionais ?? 0);
	const tone=["bg-gray-100 text-gray-700","bg-emerald-50 text-emerald-800","bg-yellow-50 text-yellow-800","bg-orange-50 text-orange-800","bg-red-50 text-red-800"][Math.min(n,4)];
	return <div className="mt-3 space-y-2 text-xs text-gray-600">
		<div className="flex flex-wrap items-center gap-2">
			<button type="button" onClick={onHistory} className={"inline-flex items-center gap-2 rounded-lg px-3 py-2 font-bold "+tone}>
				<History size={15}/>{item.historico_parcial && "Pelo menos "}{n} {n===1?"tentativa":"tentativas"} de envio
			</button>
			{n>=4 && <strong className="text-red-700">Escalar à supervisão</strong>}
			{onResend && <button type="button" onClick={onResend} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 font-bold text-blue-700"><RotateCw size={14}/>Registrar reenvio</button>}
		</div>
		{item.ultimo_envio && <p>Último envio: {formatDateTime(item.ultimo_envio)} · {item.enviado_por || "Responsável não registrado"}</p>}
		{item.ultimo_motivo && <p className="break-words">Último motivo: {item.ultimo_motivo.replace(/Enviado ao t[eé]cnico/g,"Enviado à regional")}</p>}
	</div>;
}

export function RegionalRanking({ rows, filters, onChange }) {
	const totals = key => rows.reduce((total,row)=>total+row[key],0);
	return <section className="mt-4 border-t pt-4">
		<h3 className="font-bold text-gray-950">Reincidência por regional</h3>
		<p className="mb-3 text-sm text-gray-600">{totals("total") - totals("recontatos")} na fila · {totals("recontatos")} em recontato · {totals("reincidentes")} com reenvio · {totals("atrasados")} há mais de 24 h desde o último envio</p>
		<div className="max-h-72 overflow-auto">
			<table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
				<thead className="sticky top-0 bg-gray-50 text-xs text-gray-600"><tr>
					{["Regional","Na fila","Em recontato","2+ envios","3+ envios","Reincidência","2+ com motivo regional","Mais de 24 h"].map((title,i)=><th key={title} className={"p-2 "+(!i?"text-left":"")}>{title}</th>)}
				</tr></thead>
				<tbody>{rows.map(row=><tr key={row.regional} className={row.regional===filters.regional?"bg-blue-50":"border-b"}>
					<td className="p-2 text-left"><button type="button" className="font-semibold text-blue-700" aria-pressed={row.regional===filters.regional} onClick={()=>onChange({...filters,regional:filters.regional===row.regional?"":row.regional})}>{row.regional}</button></td>
					<td className="p-2">{row.total - row.recontatos}</td><td className="p-2">{row.recontatos}</td><td className="p-2 font-bold">{row.reincidentes}</td><td className="p-2">{row.tres}</td>
					<td className="p-2">{(row.reincidentes/row.total).toLocaleString("pt-BR",{style:"percent",maximumFractionDigits:1})}</td>
					<td className="p-2">{row.comMotivoRegional}</td><td className="p-2">{row.atrasados}</td>
				</tr>)}</tbody>
			</table>
		</div>
		<p className="my-2 text-xs text-gray-600">Reincidência: 2 ou mais envios por O.S. entre as enviadas e as que voltaram para recontato. Sem número de O.S., conta-se o agendamento. Motivo regional exige justificativa registrada.</p>
		<div className="flex flex-wrap items-center gap-3 text-sm">
			<select className="rounded-lg border p-2" aria-label="Regional" value={filters.regional||""} onChange={e=>onChange({...filters,regional:e.target.value})}>
				<option value="">Todas as regionais</option>{rows.map(r=><option key={r.regional}>{r.regional}</option>)}
			</select>
			<select className="rounded-lg border p-2" aria-label="Tentativas mínimas" value={filters.minAttempts||""} onChange={e=>onChange({...filters,minAttempts:e.target.value})}>
				<option value="">Todas as tentativas</option>{[2,3,4].map(n=><option value={n} key={n}>{n} ou mais envios</option>)}
			</select>
			<label><input type="checkbox" checked={filters.overdue==="1"} onChange={e=>onChange({...filters,overdue:e.target.checked?"1":""})}/> Mais de 24 h</label>
			<button type="button" className="font-semibold text-blue-700" onClick={()=>onChange({})}>Limpar filtros da fila</button>
		</div>
	</section>;
}
