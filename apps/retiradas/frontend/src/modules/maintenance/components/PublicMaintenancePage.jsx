import { CheckCircle2, Clock3, RefreshCw, ShieldAlert, Wrench } from "lucide-react";
import { useState } from "react";
import { getPublicMaintenanceStatus } from "../services/maintenanceService";
import { publicMaintenanceMessage } from "./maintenanceMessage";
import "./maintenance.css";

function remainingLabel(value) {
	if (!value) return "Retorno assim que os ajustes forem concluídos";
	const remaining = Math.max(0, new Date(value).getTime() - Date.now());
	const minutes = Math.ceil(remaining / 60_000);
	if (!minutes) return "Retorno em instantes";
	if (minutes < 60) return `Previsão: ${minutes} min`;
	const hours = Math.floor(minutes / 60);
	const rest = minutes % 60;
	return `Previsão: ${hours}h${rest ? ` ${rest}min` : ""}`;
}

export default function PublicMaintenancePage({ status, onStatusChange }) {
	const [checking, setChecking] = useState(false);
	const estimate = remainingLabel(status?.scheduledEndAt);

	const checkAgain = async () => {
		setChecking(true);
		try {
			onStatusChange?.(await getPublicMaintenanceStatus());
		} finally {
			setChecking(false);
		}
	};

	return (
		<main className="maintenance-public-shell">
			<section className="maintenance-public-hero">
				<div className="maintenance-public-copy">
					<div className="maintenance-running-badge">
						<ShieldAlert size={19} />
						Manutenção em andamento
					</div>
					<h1>
						Ops... estamos fazendo
						<span> alguns ajustes.</span>
					</h1>
					<p>{publicMaintenanceMessage(status?.message)}</p>
					<div className="maintenance-estimate">
						<span><Clock3 size={25} /></span>
						<div>
							<strong>Já estamos trabalhando</strong>
							<small>{estimate}. Consulte pelo botão abaixo.</small>
						</div>
					</div>
					<button type="button" onClick={checkAgain} disabled={checking}>
						<RefreshCw size={21} className={checking ? "animate-spin" : ""} />
						Verificar novamente
					</button>
				</div>
				<div className="maintenance-public-art">
					<img
						src="/retorninho-maintenance-20261024.webp"
						alt="Retorninho trabalhando na manutenção do sistema"
					/>
				</div>
			</section>

			<section className="maintenance-public-details" aria-label="Informações da manutenção">
				<div><Wrench size={26} /><span><strong>O que aconteceu?</strong><small>O sistema precisa de manutenção.</small></span></div>
				<div><RefreshCw size={26} /><span><strong>O que estamos fazendo?</strong><small>A equipe está validando as APIs e os serviços.</small></span></div>
				<div><CheckCircle2 size={26} /><span><strong>Voltaremos em breve</strong><small>O acesso será liberado automaticamente.</small></span></div>
			</section>
		</main>
	);
}
