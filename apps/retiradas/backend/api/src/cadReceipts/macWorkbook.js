const { Worker, isMainThread, workerData, parentPort } = require("node:worker_threads");
const titles = { Fechada: "O.S. fechadas", Aberta: "O.S. abertas", Loja: "Atendimentos de loja" };
const columns = ["Número","Data","Tipo","Código do cliente","Cliente","Contrato","Cidade","Regional","Técnico","MAC ou série","Somente no contrato","Situação","Evidência","CAD vinculado","Localizado nos CADs","Itens vinculados","Itens previstos"];
function workbook({rows,from,to,stage}) {
	const X = require("xlsx");
	const book = X.utils.book_new();
	for(const [key,title] of Object.entries(titles)){
		if(stage && stage!==key) continue;
		const list=rows.filter(r=>r.stage===key);
		const sheet=X.utils.aoa_to_sheet([
			["REVO | Auditoria de MACs | "+title+" | "+from+" a "+to+" | "+list.length+" registros"],
			columns,...list.map(r=>[r.number.replace(/^loja:/,""),new Date(r.day+"T00:00:00"),r.os_type,String(r.code??""),r.name,String(r.service??""),r.city,r.regional,r.tech,r.mac,r.candidate,r.state,r.note,r.cad,r.stock,r.links,r.slots])
		],{dense:true,dateNF:"dd/mm/yyyy"});
		sheet["!cols"]=[26,15,38,20,42,18,25,26,36,36,34,22,55,27,30,19,19].map(wch=>({wch}));
		sheet["!merges"]=[X.utils.decode_range("A1:Q1")];
		sheet["!autofilter"]={ref:"A2:Q"+(list.length+2)};
		X.utils.book_append_sheet(book,sheet,title);
	}
	return X.write(book,{type:"buffer",bookType:"xlsx",compression:true});
}
// Keep the large XML serialization off the API event loop.
let busy=false;
async function generate(rows,from,to,stage){
	if(busy) throw Object.assign(new Error("Exportação em andamento."),{status:429});
	busy=true;
	try {
		return await new Promise((resolve,reject)=>{
			const worker=new Worker(__filename,{workerData:{rows,from,to,stage}});
			worker.once("message",bytes=>resolve(Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength)));
			worker.once("error",reject);
			worker.once("exit",()=>reject(new Error("Arquivo não gerado.")));
		});
	} finally {busy=false;}
}
if(!isMainThread && workerData?.rows) {
	const bytes=workbook(workerData);
	parentPort.postMessage(bytes,[bytes.buffer]);
}
module.exports={generate};
