const TECHNICAL_MODEL_RULES = [
	{ pattern: /\b(EG\s*8145\s*X6(?:[- ]*10)?)\b/i, technology: "AX", wifi: "WI_FI_6", ethernet: "GIGABIT" },
	{ pattern: /\b(EG\s*8041\s*X6|XX\s*530V|H3601|F6600P|F6201B)\b/i, technology: "AX", wifi: "WI_FI_6", ethernet: "GIGABIT" },
	{ pattern: /\b(EG\s*8145\s*V5|HG8245Q2|HS8546V5)\b/i, technology: "AC", wifi: "WI_FI_5", ethernet: "GIGABIT" },
	{ pattern: /\b(RF\s*1200|RG\s*1200|GF\s*1200|W5[- ]1200G|TWIBI GIGA)\b/i, technology: "AC", wifi: "WI_FI_5", ethernet: "GIGABIT" },
	{ pattern: /\b(ARCHER\s*C20|ARCHER\s*C5W?|EC220[- ]G5|EC225[- ]G5|XX230V)\b/i, technology: "AC", wifi: "WI_FI_5", ethernet: "GIGABIT" },
	{ pattern: /\b(H198A|H199A|F670|F680|HG6145D2|HG6145F3|HG6145F|HG6245D|FD604GWD|HT803G[- ]WS2)\b/i, technology: "AC", wifi: "WI_FI_5", ethernet: "GIGABIT" },
	{ pattern: /\b(HG8546M|EG8141A5|IWR ?3000N|IWR ?1000N|RF\s*301K)\b/i, technology: "FAST", wifi: "WI_FI_4", ethernet: "FAST_ETHERNET" },
	{ pattern: /\b((?:TL[- ]WR|TP[- ]?LINK\s*)840N)\b/i, technology: "FAST", wifi: "WI_FI_4", ethernet: "FAST_ETHERNET" },
	{ pattern: /\b((?:TL[- ]WR|TPLINK\s*)849N|W5[- ]1200F|HG6143D|AN5506)\b/i, technology: "FAST", wifi: "WI_FI_4", ethernet: "FAST_ETHERNET" },
	{ pattern: /\b(INTELBRAS\s+R1)\b/i, technology: "BRIDGE", wifi: "SEM_WIFI", ethernet: "GIGABIT" },
];
module.exports=TECHNICAL_MODEL_RULES;
