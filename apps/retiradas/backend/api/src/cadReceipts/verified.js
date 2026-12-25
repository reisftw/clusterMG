const {serials}=require("./discover");

// Keep contract evidence separate from the array used to close orders by stock match.
const fillOpen=`with evidence as (
 select distinct h.hubsoft_number num,h.raw_excerpt->>'codigo_cliente' code,
 h.raw_excerpt->>'id_cliente_servico' service,c.source_id,c.items
 from hubsoft_sync_records h join cad_mac_checks c on c.os='aberta:'||h.hubsoft_number
 and c.source_id=h.hubsoft_id::text||':'||(h.raw_excerpt->>'id_cliente_servico')
 where h.active and h.profile in ('MAPA','MATCH') and h.source_status in ('pendente','aguardando_agendamento')
 and c.items#>>'{0,serial}' ~ '^[A-F0-9]{12}$' and c.items#>>'{0,serial}' not in ('FFFFFFFFFFFF','000000000000')
 and not exists(select from jsonb_array_elements(c.items) i where i->>'code'<>h.raw_excerpt->>'codigo_cliente'
 or i->>'service'<>h.raw_excerpt->>'id_cliente_servico')
), conflicts as (
 select i->>'serial' serial from evidence e cross join lateral jsonb_array_elements(e.items) i
 group by 1 having count(distinct (e.code,e.service))>1
)
update ordens_servico o set mac_addr=e.items#>>'{0,serial}',
 source_payload=o.source_payload||jsonb_build_object('mac_hubsoft',jsonb_build_object('source',e.source_id,'items',e.items))
 from evidence e where o.num_os=e.num and o.codigo_cliente=e.code
 and o.source_payload->>'id_cliente_servico'=e.service
 and not exists(select from jsonb_array_elements(e.items) i join conflicts f on f.serial=i->>'serial')
 and o.source_collection in ('ordens_abertas','match_os_abertas')
 and coalesce(o.mac_addr,'') in ('','FFFFFFFFFFFF','00:00:00:00:00:00','FF:FF:FF:FF:FF:FF','000000000000')
 and coalesce(o.macs_equipamento,'[]'::jsonb)='[]'::jsonb`;

async function verify(db,request,mid){
 const data=await request("/api/v1/estoque/movimento_estoque/"+mid);
 const m=data.movimento_estoque;
 if(!m?.origem?.id_cliente||!m.origem.id_cliente_servico||!m.id_ordem_servico||!Array.isArray(data.produtos?.lista))return [];
 if(m.id_movimento_estoque&&String(m.id_movimento_estoque)!==String(mid))throw Error("Movimento divergente");
 const {rows}=await db.query(`select os_number from equipment_recovery_snapshots where os_id::text=$1
 and raw_snapshot#>>'{rawExcerpt,id_cliente_servico}'=$2 and raw_snapshot#>>'{rawExcerpt,id_cliente}'=$3`,
 [m.id_ordem_servico,m.origem.id_cliente_servico,m.origem.id_cliente]);
 if(rows.length!==1)return [];
 const found=[];
 for(const p of data.produtos.lista){
  if(!p.controle_patrimonial||!p.id_movimento_estoque_produto||!p.id_produto)continue;
  const items=await serials(request,"movimento_estoque/produto",{id_movimento_estoque_produto:p.id_movimento_estoque_produto},p,"movimento");
  for(const item of items)found.push({...item,mid:String(mid),number:rows[0].os_number,
   oid:String(m.id_ordem_servico),service:String(m.origem.id_cliente_servico),client:String(m.origem.id_cliente)});
 }
 return found;
}
async function review(db,request,mid){
 const items=await verify(db,request,mid);
 await db.query(`insert into cad_mac_checks(os,source_id,items,status,checked,retry_at)
 values('mov:'||$1,$1,$2::jsonb,$3,now(),case when $2::jsonb='[]'::jsonb then now()+interval '7 days' end)
 on conflict(os) do update set items=excluded.items,status=excluded.status,checked=now(),retry_at=excluded.retry_at
 where cad_mac_checks.items='[]'::jsonb`,[String(mid),JSON.stringify(items),items.length?"Movimento verificado":"Revisar vínculo"]);
 return items;
}
async function reviewNext(db,request){
 // Apply the limit after the join: almost all recent movements may already be checked.
 const {rows}=await db.query(`with candidates as materialized (
 select distinct m.movimento_estoque_id mid,m.emitido_em
 from movimentacoes_estoque m join equipment_recovery_snapshots s on s.os_number=m.os_numero
 left join cad_mac_checks c on c.os='mov:'||m.movimento_estoque_id
 where m.os_collection='equipment_recovery_snapshots' and m.movimento_estoque_id ~ '^[1-9][0-9]*$'
 and (c.os is null or c.retry_at<=now())
 and (upper(trim(m.parceiro_nome))<>upper(trim(s.raw_snapshot#>>'{rawExcerpt,cliente_nome}'))
 or abs(extract(epoch from m.emitido_em-s.closed_at))>259200))
 select mid,emitido_em from candidates
 order by emitido_em desc,mid limit 2`);
 for(const row of rows)await review(db,request,row.mid);
}
module.exports={fillOpen,verify,review,reviewNext};
