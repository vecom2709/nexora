/** Sendungsverfolgung: Erkennung gaengiger EU-Paketdienste und Aufbau der Tracking-URL aus der Sendungsnummer. */

export type CarrierKey = "dhl" | "gls" | "brt" | "dpd" | "ups" | "poste_italiane" | "sda" | "fedex" | "tnt";

type CarrierDef = { key: CarrierKey; label: string; aliases: string[]; url: (n: string) => string };

const CARRIERS: CarrierDef[] = [
  {
    key: "dhl",
    label: "DHL",
    aliases: ["dhl", "dhlexpress", "dhlparcel", "dhlpaket", "deutschepost"],
    url: (n) => `https://www.dhl.com/global-en/home/tracking.html?tracking-id=${n}&submit=1`,
  },
  {
    key: "gls",
    label: "GLS",
    aliases: ["gls", "glsitaly", "glsitalia", "glsgroup", "generallogisticssystems"],
    url: (n) => `https://gls-group.com/EU/en/parcel-tracking?match=${n}`,
  },
  {
    key: "brt",
    label: "BRT",
    aliases: ["brt", "bartolini", "brtbartolini", "brtcorriereespresso"],
    url: (n) => `https://vas.brt.it/vas/sped_det_show.hsm?referer=sped_numspe_par.htm&Nspediz=${n}`,
  },
  {
    key: "dpd",
    label: "DPD",
    aliases: ["dpd", "dpdgroup", "dpdde", "geopost"],
    url: (n) => `https://tracking.dpd.de/status/en_US/parcel/${n}`,
  },
  {
    key: "ups",
    label: "UPS",
    aliases: ["ups", "unitedparcelservice", "upsstandard", "upsexpress"],
    url: (n) => `https://www.ups.com/track?tracknum=${n}`,
  },
  {
    key: "poste_italiane",
    label: "Poste Italiane",
    aliases: ["posteitaliane", "poste", "posteit", "postedelivery", "postedeliverybusiness", "crono"],
    url: (n) => `https://www.poste.it/cerca/index.html#/risultati-spedizioni/${n}`,
  },
  {
    key: "sda",
    label: "SDA",
    aliases: ["sda", "sdaexpress", "sdaexpresscourier"],
    url: (n) => `https://www.sda.it/wps/portal/Servizi_online/dettaglio-spedizione?locale=it&tracing.letteraVettura=${n}`,
  },
  {
    key: "fedex",
    label: "FedEx",
    aliases: ["fedex", "federalexpress", "fedexexpress"],
    url: (n) => `https://www.fedex.com/fedextrack/?trknbr=${n}`,
  },
  {
    key: "tnt",
    label: "TNT",
    aliases: ["tnt", "tntexpress", "tntitaly", "tntglobalexpress"],
    url: (n) => `https://www.tnt.com/express/en_gb/site/shipping-tools/tracking.html?searchType=con&cons=${n}`,
  },
];

function squash(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function findCarrier(carrier: string | null | undefined): CarrierDef | null {
  if (!carrier) return null;
  const s = squash(carrier);
  if (s === "") return null;
  const exact = CARRIERS.find((c) => c.aliases.includes(s));
  if (exact) return exact;
  // Laengste Uebereinstimmung am Anfang, z. B. "DHL Express Worldwide" -> dhl, "SDA Express Courier" -> sda.
  let best: { def: CarrierDef; length: number } | null = null;
  for (const def of CARRIERS) {
    for (const alias of def.aliases) {
      if (s.startsWith(alias) && (!best || alias.length > best.length)) best = { def, length: alias.length };
    }
  }
  return best?.def ?? null;
}

/** Erkennt den Paketdienst aus einer frei geschriebenen Bezeichnung; null, wenn unbekannt. */
export function normalizeCarrier(carrier: string | null | undefined): CarrierKey | null {
  return findCarrier(carrier)?.key ?? null;
}

/** Einheitliche Anzeigebezeichnung; unbekannte Paketdienste bleiben unveraendert. */
export function carrierLabel(carrier: string | null | undefined): string | null {
  if (!carrier || carrier.trim() === "") return null;
  return findCarrier(carrier)?.label ?? carrier.trim();
}

/** Tracking-URL aus Paketdienst und Sendungsnummer; null, wenn der Paketdienst unbekannt ist oder die Nummer fehlt. */
export function buildTrackingUrl(carrier: string | null | undefined, trackingNumber: string | null | undefined): string | null {
  const def = findCarrier(carrier);
  const number = trackingNumber?.replace(/\s+/g, "") ?? "";
  if (!def || number === "") return null;
  return def.url(encodeURIComponent(number));
}

export function listSupportedCarriers(): { key: CarrierKey; label: string }[] {
  return CARRIERS.map((c) => ({ key: c.key, label: c.label }));
}
