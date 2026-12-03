const LEGACY_YEAR = 2026;

function normalizeYear(value) {
	const year = Number(value) || new Date().getFullYear();
	if (!Number.isInteger(year) || year < 2020 || year > 2100) {
		throw new Error("Ano inválido.");
	}
	return year;
}

function documentId(month, year) {
	const normalizedYear = normalizeYear(year);
	return normalizedYear === LEGACY_YEAR ? month : `${normalizedYear}-${month}`;
}

function path(collection, month, year) {
	return `${collection}/${documentId(month, year)}`;
}

function descriptor(collection, month, year, data) {
	const normalizedYear = normalizeYear(year);
	const id = documentId(month, normalizedYear);
	return {
		path: `${collection}/${id}`,
		collectionPath: collection,
		documentId: id,
		parentPath: null,
		data: { ...data, month, ano: normalizedYear, year: normalizedYear },
	};
}

module.exports = { LEGACY_YEAR, descriptor, documentId, normalizeYear, path };
