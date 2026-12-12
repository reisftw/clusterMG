const db = require("../db");
const STATUS = new Set(["NAO_ENVIADO", "ENVIADO"]);
const text = (value) => String(value ?? "").trim();
function actor(user = {}) { return { id: text(user.uid || user.id || user.userId || user.email), name: text(user.profile?.nome || user.profile?.displayName || user.nome || user.displayName || user.email || "Usuário") }; }

async function statuses(keys = []) {
	const safeKeys = [...new Set(keys.map(text).filter(Boolean))].slice(0, 500);
	if (!safeKeys.length) return [];
	return (await db.query("select * from agendamentos_backoffice_despachos where dispatch_key=any($1::text[])", [safeKeys])).rows;
}

async function setStatus(input = {}, user = {}) {
	const dispatchKey = text(input.dispatchKey); const status = text(input.status).toUpperCase();
	if (!dispatchKey || !STATUS.has(status)) { const error = new Error("Despacho ou status inválido."); error.statusCode = 422; throw error; }
	const by = actor(user); const client = await db.connect();
	try {
		await client.query("begin");
		const previous = await client.query("select * from agendamentos_backoffice_despachos where dispatch_key=$1 for update", [dispatchKey]);
		const before = previous.rows[0]?.status || "NAO_ENVIADO";
		const result = await client.query(`insert into agendamentos_backoffice_despachos
		 (dispatch_key,data_agendamento,regional,area,destinatario_nome,destinatario_telefone,cidades,agendamento_ids,status,enviado_em,enviado_por_id,enviado_por_nome,atualizado_em)
		 values ($1,$2::date,$3,$4,$5,nullif($6,''),$7::jsonb,$8::jsonb,$9,case when $9='ENVIADO' then now() else null end,case when $9='ENVIADO' then $10 else null end,case when $9='ENVIADO' then $11 else null end,now())
		 on conflict (dispatch_key) do update set data_agendamento=excluded.data_agendamento,regional=excluded.regional,area=excluded.area,destinatario_nome=excluded.destinatario_nome,destinatario_telefone=excluded.destinatario_telefone,cidades=excluded.cidades,agendamento_ids=excluded.agendamento_ids,status=excluded.status,enviado_em=excluded.enviado_em,enviado_por_id=excluded.enviado_por_id,enviado_por_nome=excluded.enviado_por_nome,atualizado_em=now() returning *`,
		[dispatchKey,input.date,text(input.regional),text(input.area),text(input.recipientName),text(input.recipientPhone),JSON.stringify(input.cities || []),JSON.stringify(input.appointmentIds || []),status,by.id,by.name]);
		await client.query(`insert into agendamentos_backoffice_despachos_historico (dispatch_key,evento,status_anterior,status_novo,usuario_id,usuario_nome,dados) values ($1,$2,$3,$4,$5,$6,$7::jsonb)`, [dispatchKey,status === "ENVIADO" ? "ENVIO_CONFIRMADO" : "ENVIO_REABERTO",before,status,by.id,by.name,JSON.stringify({ regional: input.regional, area: input.area, recipientName: input.recipientName, cities: input.cities || [], appointmentIds: input.appointmentIds || [] })]);
		await client.query("commit"); return result.rows[0];
	} catch (error) { await client.query("rollback").catch(() => {}); throw error; } finally { client.release(); }
}

async function history({ page = 1, limit = 50, search = "" } = {}) {
	const safePage=Math.max(Number.parseInt(page,10)||1,1); const safeLimit=Math.min(Math.max(Number.parseInt(limit,10)||50,1),100); const params=[]; let where="";
	if(text(search)){params.push(`%${text(search)}%`);where=`where concat_ws(' ',d.regional,d.area,d.destinatario_nome,h.usuario_nome,h.evento) ilike $1`;}
	params.push(safeLimit,(safePage-1)*safeLimit);
	const result=await db.query(`select h.*,d.data_agendamento,d.regional,d.area,d.destinatario_nome,d.destinatario_telefone,d.cidades,d.agendamento_ids,count(*) over()::int total_count from agendamentos_backoffice_despachos_historico h join agendamentos_backoffice_despachos d on d.dispatch_key=h.dispatch_key ${where} order by h.criado_em desc,h.id desc limit $${params.length-1} offset $${params.length}`,params);
	return {items:result.rows.map(({total_count:_total,...row})=>row),total:result.rows[0]?.total_count||0,page:safePage,limit:safeLimit};
}
module.exports={statuses,setStatus,history};
