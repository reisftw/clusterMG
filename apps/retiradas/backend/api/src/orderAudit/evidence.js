function inspect(row,order){
 if(!order||String(order.numero_ordem_servico)!==row.number||String(order.id_ordem_servico)!==String(row.source_id)||order.status!=="finalizado")throw new Error("O.S. não confirmada");
 const files=order.anexos;
 if(!Array.isArray(files))throw new Error("Anexos indisponíveis");
 const images=files.filter(f=>f.is_image===true||/^(jpe?g|png|webp|heic)$/i.test(f.extensao));
 if(!images.length&&Number(order.anexos_count)>files.length)throw new Error("Anexos incompletos");
 return {images,evidence:{
  rule:"photo-presence-v1",text:String(order.descricao_fechamento||"").trim().slice(0,6000),
  photos:images.length,attachments:files.length,signed:Boolean(order.assinatura),
  equipment:order.equipamentos_count??order.equipamentos?.length??null
 }};
}
async function read(row,request){
 if(!/^\d+$/.test(row.source_id))throw new Error("Identificador inválido");
 const result=await request("/api/v1/ordem_servico/"+row.source_id);
 return inspect(row,result.ordem_servico);
}
// Run independently of delivery accounting. New closures precede historical catch-up.
async function collect(db,request){
 const {rows}=await db.query(`select s.os_number as number,s.os_id::text source_id,s.closed_at
 from equipment_recovery_snapshots s left join service_order_audit a
 on a.number=s.os_number and a.source_id=s.os_id::text and a.closed=s.closed_at
 where s.closed_at<=now() and s.os_number<>'' and (
 a.number is null or (a.failed and a.attempted<now()-interval '30 minutes')
 or (not a.failed and (a.evidence->>'rule') is distinct from 'photo-presence-v1')
 or (not a.failed and s.closed_at>now()-interval '1 day' and a.checked<now()-interval '30 minutes'))
 order by (s.closed_at>now()-interval '1 day') desc,case when a.failed then 1 else 0 end,s.closed_at desc,a.attempted nulls first limit 40`);
 const start=Date.now();
 let errors=0;
 for(const row of rows){
  if(Date.now()-start>50000||errors>=3)break;
  let evidence=null;
  try{
   const result=await read(row,request);
   evidence=result.evidence;
   errors=0;
  }
  catch(error){errors++;console.warn("[order-audit] consulta",error.statusCode||error.code||error.name);}
  await db.query(`insert into service_order_audit as a(number,source_id,closed,evidence,checked,failed)
   values($1,$2,$3,$4,case when $4::jsonb is not null then now() end,$4::jsonb is null)
   on conflict(number) do update set source_id=excluded.source_id,closed=excluded.closed,
   attempted=now(),failed=excluded.failed,
   evidence=case when excluded.failed and a.source_id=excluded.source_id and a.closed=excluded.closed
     then a.evidence else excluded.evidence end,
   checked=case when excluded.failed and a.source_id=excluded.source_id and a.closed=excluded.closed
     then a.checked else excluded.checked end`,
   [row.number,row.source_id,row.closed_at,evidence]);
  await new Promise(resolve=>setTimeout(resolve,550));
 }
}
function classify(row){
 if(row.confirmation)return "OK · Manual";
 if(!row.failed&&row.evidence?.photos>0)return "OK · Com foto";
 if(row.moves?.length)return "OK · Devolução vinculada";
 if(row.failed)return "Falha na consulta";
 if(!row.evidence)return "Na fila";
 return "Revisar · Sem foto ou devolução";
}
module.exports={inspect,read,collect,classify};
