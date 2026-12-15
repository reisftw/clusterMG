const root="/api/v1/estoque/movimento_estoque/";
const day=t=>new Date(t).toLocaleDateString("sv-SE",{timeZone:"America/Sao_Paulo"});

function owner(rows,m,date){
 const candidates=rows.filter(d=>d.service===String(m.id_vinculo_origem)&&d.client===String(m.origem?.id_cliente)
  && Math.abs(Date.parse(day(d.closed))-Date.parse(date))<=86400000);
 const exact=candidates.filter(d=>m.id_ordem_servico&&String(m.id_ordem_servico)===d.orderId);
 if(exact.length===1)return exact[0];
 const eligible=candidates.filter(d=>!m.id_ordem_servico||d.key.startsWith("loja:"));
 const same=eligible.filter(d=>day(d.closed)===date);
 return same.length===1?same[0]:eligible.length===1?eligible[0]:null;
}

async function history(d,rows,request,parse){
 const t=Date.parse(d.closed);
 const start=day(t-86400000),end=day(t+86400000);
 const body={cliente:{id_cliente:Number(d.client)},tipo_data:"data_movimento",order_by:"data_movimento",order_by_key:"DESC",
  data_inicio:start+" 00:00:00",data_fim:end+" 23:59:59",data_movimento:null,busca_cliente:"nome_razaosocial",porPagina:100,page:1};
 const dates=(await request(root+"index",{method:"POST",body})).movimentos_estoque;
 if(Number(dates.last_page)>1)throw Error("Histórico incompleto");
 const found=new Map();
 for(const {data_movimento:date} of dates.data){
  const page=(await request(root+"detalhes",{method:"POST",body:{...body,data_movimento:date}})).movimentos;
  if(Number(page.last_page)>1)throw Error("Incomplete history");
  for(const r of page.data){
   if(!r.id||!["retirada","retorno_estoque","devolucao_comodato"].includes(r.tipo_prefixo))continue;
   const items=parse(r);
   if(!items.length)continue;
   const {movimento_estoque:m}=await request(root+r.id);
   if(m.vinculo_origem==="cliente_servico"&&owner(rows,m,date)?.key===d.key)found.set(String(r.id),{date,items:withMovement(items,r)});
  }
 }
 return found;
}
function withMovement(items,r){
 const type=r.tipo_prefixo==="retorno_estoque"?"Retorno ao estoque":r.tipo_prefixo==="retirada"?"Retirada":"Devolução de comodato";
 return items.map(i=>({...i,movement:String(r.id),movementType:type}));
}
module.exports={history,owner,withMovement};
