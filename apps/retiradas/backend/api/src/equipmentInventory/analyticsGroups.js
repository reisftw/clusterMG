const dimensions = ["technology", "category", "regional", "city", "neighborhood", "age_band"];

// Normalize before grouping: empty labels and "Nao informado" belong to the same group.
async function readGroups(db, base, aging) {
	const labels = dimensions.map(key => key + "_label");
	const columns = dimensions.map((key, index) =>
		`coalesce(nullif(${key === "age_band" ? aging : key},''),'Nao informado') as ${labels[index]}`
	);
	const { rows } = await db.query(`with assets as (
		select client_id,client_code,technology,reference_value,current_value,${columns.join(",")}
		from patrimonial_assets where ${base}
	)
	select grouping(${labels.join(",")}) as mask, coalesce(${labels.join(",")}) as name,
		count(distinct coalesce(nullif(client_id,''),client_code))::int clients,count(*)::int equipment,
		coalesce(sum(reference_value),0)::numeric reference_value,coalesce(sum(current_value),0)::numeric current_value,
		count(*) filter(where technology='AX')::int ax,count(*) filter(where technology='AC')::int ac,
		count(*) filter(where technology='FAST')::int fast,count(*) filter(where technology='NAO_IDENTIFICADO')::int unknown
		from assets group by grouping sets (${labels.join(",")}) order by current_value desc`);
	const groups = dimensions.map(() => ({ rows: [] }));
	// GROUPING marks absent columns, starting with the last one in the low bit.
	const byMask = new Map(groups.map((group, index) =>
		[(2 ** dimensions.length - 1) - 2 ** (dimensions.length - index - 1), group]));
	for (const { mask, ...item } of rows) byMask.get(mask).rows.push(item);
	return groups;
}

module.exports = { readGroups };
