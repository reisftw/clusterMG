export function whatsappUrl(telefone = "") {
	const numero = String(telefone).replace(/\D/g, "");
	const comDDI = numero.startsWith("55") ? numero : `55${numero}`;
	return `https://wa.me/${comDDI}`;
}
