import { useState } from "react";
import { BatteryFull, Signal, Smartphone, Wifi } from "lucide-react";
import logo from "../assets/revo-logo.webp";
import retorninho from "../assets/retorninho.png";

export default function AppPreview({ active, notesDraft, draft }) {
	const [source, setSource] = useState("current");
	const [about, setAbout] = useState(false);
	const editing = source === "draft";
	const version = editing ? draft : active;
	const label = editing ? "Rascunho" : active ? "Publicada" : "Sem publicação";
	const name = version?.versionName?.trim() || "Não informada";
	const lines = (editing ? draft.notes : notesDraft)
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
	return (
		<section className="panel phone-panel" aria-labelledby="preview-title">
			<header className="panel-heading">
				<span className="icon-tile blue">
					<Smartphone size={20} />
				</span>
				<div>
					<h2 id="preview-title">Prévia no aplicativo</h2>
					<p>Novidades e informações da versão.</p>
				</div>
			</header>
			<div className="phone-panel-body">
				<label htmlFor="phone-source">Versão para visualizar</label>
				<select id="phone-source" value={source} onChange={(event) => setSource(event.target.value)}>
					<option value="current">Versão publicada</option>
					<option value="draft">Nova versão (rascunho)</option>
				</select>
				<div className="phone-stage">
					<div className="phone-frame">
						<div className="phone-screen">
							<div className="phone-status-bar" aria-hidden="true">
								<Signal size={14} />
								<span className="phone-island" />
								<span>
									<Wifi size={13} />
									<BatteryFull size={16} />
								</span>
							</div>
							<div className="phone-app-header">
								<img src={logo} alt="REVO" />
								<span className={editing ? "status warn" : active ? "status success" : "status"}>
									{label}
								</span>
							</div>
							<div
								className="phone-content"
								role="region"
								tabIndex={0}
								aria-label="Tela do aplicativo"
								key={source}
							>
								<div className="phone-hero">
									<img src={retorninho} alt="" />
									<div>
										<span className="phone-kicker">REVO</span>
										<h3>
											Novidades
											<br />
											do aplicativo
										</h3>
									</div>
								</div>
								<div className="phone-version">{version ? "Versão " + name : "Nenhum APK publicado"}</div>
								<div className="phone-switch" role="group" aria-label="Conteúdo da prévia">
									<button type="button" aria-pressed={!about} onClick={() => setAbout(false)}>
										Novidades
									</button>
									<button type="button" aria-pressed={about} onClick={() => setAbout(true)}>
										Sobre
									</button>
								</div>
								<div className="phone-view">
									{about ? (
										<>
											<h4>Informações da versão</h4>
											<dl className="phone-info">
												<div>
													<dt>Versão</dt>
													<dd>{name}</dd>
												</div>
												<div>
													<dt>Código</dt>
													<dd>{version?.versionCode || "Não informado"}</dd>
												</div>
												<div>
													<dt>Estado</dt>
													<dd>{label}</dd>
												</div>
											</dl>
										</>
									) : (
										<>
											<h4>O que há de novo</h4>
											{lines.length ? (
												<ul className="phone-notes">
													{lines.map((line, index) => (
														<li key={index}>{line}</li>
													))}
												</ul>
											) : (
												<p className="phone-muted">Nenhuma novidade informada.</p>
											)}
										</>
									)}
								</div>
							</div>
							<div className="phone-home-bar" />
						</div>
					</div>
				</div>
			</div>
		</section>
	);
}
