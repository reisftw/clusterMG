function inspect(row,order){
 if(!order||String(order.numero_ordem_servico)!==row.number||String(order.id_ordem_servico)!==String(row.source_id)||order.status!=="finalizado")throw new Error("O.S. não confirmada");
 const files=order.anexos;
 if(!Array.isArray(files)||Number(order.anexos_count)>files.length)throw new Error("Anexos incompletos");
 const images=files.filter(f=>f.is_image===true||/^(jpe?g|png|webp|heic)$/i.test(f.extensao));
 return {images,evidence:{
  text:String(order.descricao_fechamento||"").trim().slice(0,6000),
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
 or (not a.failed and (a.evidence->>'photos')::int>0 and (not (a.evidence?'hashes')
 or (a.evidence->'hashes' @> '[null]'::jsonb and a.attempted<now()-interval '30 minutes')))
 or (not a.failed and s.closed_at>now()-interval '1 day' and a.checked<now()-interval '30 minutes'))
 order by (s.closed_at>now()-interval '1 day') desc,a.attempted nulls first,s.closed_at desc limit 40`);
 const start=Date.now();
 let errors=0;
 for(const row of rows){
  if(Date.now()-start>50000||errors>=3)break;
  let evidence=null;
  try{
   const result=await read(row,request);
   evidence=result.evidence;
   if(evidence.photos)evidence.hashes=await require("./photos").scan(result.images);
   errors=0;
  }
  catch(error){errors++;console.warn("[order-audit] consulta",error.statusCode||error.code||error.name);}
  await db.query(`insert into service_order_audit as a(number,source_id,closed,evidence,checked,failed)
   values($1,$2,$3,$4,case when $4::jsonb is not null then now() end,$4::jsonb is null)
   on conflict(number) do update set source_id=excluded.source_id,closed=excluded.closed,
   attempted=now(),failed=excluded.failed,evidence=excluded.evidence,checked=excluded.checked`,
   [row.number,row.source_id,row.closed_at,evidence]);
  await new Promise(resolve=>setTimeout(resolve,550));
 }
}
function classify(row){
 if(row.failed)return "Falha na consulta";
 if(!row.evidence)return "Na fila";
 const text=row.evidence.text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
 const negative=/\b(nao (?:foi |houve |realizad[ao] |consegui )?(?:retir|recolh|entreg|localiz|colet)|sem (?:retirada|equipamento|coleta)|cliente (?:ausente|recus)|casa fechada|nao atend)/.test(text);
 if(row.conflicts?.length)return "Foto semelhante em outra O.S.";
 if(negative)return "Relato conflitante";
 if(row.evidence.photos){
  const hashes=row.evidence.hashes;
  if(!hashes||hashes.length!==row.evidence.photos||hashes.includes(null))return "Foto em verificação";
  if(hashes.includes("blank"))return "Foto sem detalhe suficiente";
  return "Evidência suficiente";
 }
 if(!row.moves.length && !row.exact)return "Sem movimento ou CAD exato";
 if(!row.evidence.photos&&!row.evidence.signed)return "Sem foto e assinatura";
 if(text.replace(/[^a-z0-9]/g,"").length<10)return "Relato insuficiente";
 return "Evidência suficiente";
}
module.exports={inspect,read,collect,classify};
