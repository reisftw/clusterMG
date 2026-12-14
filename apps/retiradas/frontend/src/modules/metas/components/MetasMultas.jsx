import { DailyColumns, GoalStats } from "./GoalIndicators";
const MetasMultas = ({ dados }) => {
	if (!dados) return <p className="goal-filter">Sem dados de multas para esta base.</p>;
	const { totalMultas, propMult, totalOS, multasDiarias = [] } = dados;

	return (
		<div className="goal-work goal-fines space-y-4">
			<GoalStats items={[
				["Total de multas", totalMultas ?? "—", "text-red-600"],
				["Total de retiradas", totalOS ?? "—", "text-blue-700"],
				["Retiradas por multa", propMult > 0 ? `${propMult}x` : "—", "text-purple-700"],
			]}/>

			{!multasDiarias.length && <p className="goal-filter">Sem lançamentos diários nesta base.</p>}
			{multasDiarias.length > 0 && (
				<div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
					<div className="px-5 py-4 border-b border-gray-100">
						<h3 className="text-sm font-bold text-gray-800">
							Multas e retiradas por dia
						</h3>
					</div>
					<div className="overflow-x-auto">
						<table className="min-w-[440px] w-full text-sm">
							<DailyColumns labels={["Dia","Multas lançadas","Retiradas do dia","Retiradas por multa"]}/>
							<tbody>
								{multasDiarias.map((row) => {
									const rel =
										row.lancadas > 0
											? (row.retiradas / row.lancadas).toFixed(1)
											: "—";
									return (
										<tr
											key={row.dia}
											className="border-b border-gray-50 hover:bg-gray-50 transition-colors"
										>
											<td className="px-4 py-2.5 text-center font-bold text-gray-700">
												{row.dia}
											</td>
											<td className="px-4 py-2.5 text-center text-red-600 font-semibold">
												{row.lancadas}
											</td>
											<td className="px-4 py-2.5 text-center text-blue-600 font-semibold">
												{row.retiradas}
											</td>
											<td className="px-4 py-2.5 text-center text-purple-600 font-semibold">
												{rel}
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
				</div>
			)}
		</div>
	);
};

export default MetasMultas;
