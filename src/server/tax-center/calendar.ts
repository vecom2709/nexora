/**
 * Steuerkalender (rein, ohne Datenbank): typische Fristen fuer Einzelunternehmen im regime forfettario bzw.
 * ordinario mit INPS Gestione Commercianti. Jede Frist traegt ihre Rechtsgrundlage und den Hinweis, dass sie vom
 * Commercialista zu bestaetigen ist - der Kalender ist eine Arbeitshilfe, keine verbindliche Fristenberechnung.
 *
 * Erzeugt werden die Fristen, deren Faelligkeit im angegebenen Jahr liegt (z. B. die INPS-Rate fuer das
 * 4. Quartal des Vorjahres am 16.02.). Verschiebung: faellt ein Termin auf Samstag, Sonntag oder einen
 * gesetzlichen Feiertag, gilt der naechste Werktag (Art. 7 Abs. 1 lett. h DL 70/2011; Art. 6 Abs. 8 DL 330/1994).
 * Zahlungstermine vom 1. bis 20. August werden auf den 20. August verschoben (Art. 3-quater DL 16/2012).
 * OSS-Fristen (EU-Recht) werden nicht verschoben.
 */

export type DeadlineKind =
  | "imposta_sostitutiva_saldo"
  | "imposta_sostitutiva_acconto1"
  | "imposta_sostitutiva_acconto2"
  | "irpef_saldo"
  | "irpef_acconto1"
  | "irpef_acconto2"
  | "inps_fissi"
  | "inps_eccedenza_saldo"
  | "inps_eccedenza_acconto1"
  | "inps_eccedenza_acconto2"
  | "inps_riduzione_domanda"
  | "iva_liquidazione"
  | "iva_acconto"
  | "iva_saldo_annuale"
  | "lipe"
  | "oss_dichiarazione"
  | "bollo_efatture"
  | "esterometro"
  | "dichiarazione_redditi"
  | "dichiarazione_iva";

export const DEADLINE_KINDS: readonly DeadlineKind[] = [
  "imposta_sostitutiva_saldo",
  "imposta_sostitutiva_acconto1",
  "imposta_sostitutiva_acconto2",
  "irpef_saldo",
  "irpef_acconto1",
  "irpef_acconto2",
  "inps_fissi",
  "inps_eccedenza_saldo",
  "inps_eccedenza_acconto1",
  "inps_eccedenza_acconto2",
  "inps_riduzione_domanda",
  "iva_liquidazione",
  "iva_acconto",
  "iva_saldo_annuale",
  "lipe",
  "oss_dichiarazione",
  "bollo_efatture",
  "esterometro",
  "dichiarazione_redditi",
  "dichiarazione_iva",
];

/** Fristen mit Zahlung per F24 (die uebrigen sind Erklaerungen/Meldungen). */
export const PAYABLE_KINDS: ReadonlySet<DeadlineKind> = new Set<DeadlineKind>([
  "imposta_sostitutiva_saldo",
  "imposta_sostitutiva_acconto1",
  "imposta_sostitutiva_acconto2",
  "irpef_saldo",
  "irpef_acconto1",
  "irpef_acconto2",
  "inps_fissi",
  "inps_eccedenza_saldo",
  "inps_eccedenza_acconto1",
  "inps_eccedenza_acconto2",
  "iva_liquidazione",
  "iva_acconto",
  "iva_saldo_annuale",
  "bollo_efatture",
]);

export type CalendarOptions = {
  regime: "forfettario" | "ordinario";
  ossRegistered: boolean;
  ivaPeriodicity: "monthly" | "quarterly" | null;
  crossBorderReporting: boolean;
  inpsReduction35: boolean;
};

export type DeadlineSpec = {
  kind: DeadlineKind;
  dueDate: string;
  /** Urspruenglicher Termin vor Verschiebung. */
  nominalDate: string;
  title: string;
  description: string;
  dedupeKey: string;
  /** Bezugsjahr und -abschnitt (Quartal, Monat oder Rate), z. B. 2025 / 4. */
  referenceYear: number;
  referencePart: number | null;
  payable: boolean;
};

export const CONFIRM_NOTE = "Vom Commercialista zu bestaetigen / Da confermare con il commercialista.";

const pad2 = (n: number): string => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number): string => `${y}-${pad2(m)}-${pad2(d)}`;
const lastDay = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Ostersonntag (gregorianisch, Verfahren nach Meeus/Jones/Butcher). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(year, month, day);
}

function addDays(isoDate: string, days: number): string {
  const t = new Date(`${isoDate}T00:00:00Z`).getTime() + days * 86_400_000;
  const d = new Date(t);
  return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/** Gesetzliche Feiertage in Italien (landesweit). */
export function italianHolidays(year: number): Set<string> {
  const fixed = ["01-01", "01-06", "04-25", "05-01", "06-02", "08-15", "11-01", "12-08", "12-25", "12-26"].map((md) => `${year}-${md}`);
  return new Set([...fixed, addDays(easterSunday(year), 1)]);
}

/** Naechster Werktag ab (einschliesslich) dem Datum. */
export function nextBusinessDay(isoDate: string): string {
  let current = isoDate;
  for (let guard = 0; guard < 10; guard++) {
    const day = new Date(`${current}T00:00:00Z`).getUTCDay();
    const holidays = italianHolidays(Number(current.slice(0, 4)));
    if (day !== 0 && day !== 6 && !holidays.has(current)) return current;
    current = addDays(current, 1);
  }
  return current;
}

/** Faelligkeit nach Verschiebungsregeln. */
export function shiftDueDate(nominal: string, opts: { payment: boolean; shift: boolean }): string {
  let date = nominal;
  if (opts.payment && date.slice(5, 7) === "08" && Number(date.slice(8, 10)) <= 20) date = `${date.slice(0, 4)}-08-20`;
  return opts.shift ? nextBusinessDay(date) : date;
}

type Draft = { kind: DeadlineKind; nominal: string; title: string; basis: string; ref: number; part: number | null; shift?: boolean };

const QUARTER_LABEL = ["", "I", "II", "III", "IV"];
const MONTHS_IT = ["", "gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];

/** Alle Fristen mit Faelligkeit im Jahr `year`. */
export function buildDeadlines(year: number, opts: CalendarOptions): DeadlineSpec[] {
  const Y = year;
  const prev = Y - 1;
  const drafts: Draft[] = [];
  const push = (d: Draft): void => {
    drafts.push(d);
  };

  // INPS Gestione Commercianti: contributi fissi in vier Raten (Bezugsjahr: Raten 1-3 im Jahr, Rate 4 am 16.02. des Folgejahres).
  const inpsBasis = "L. 233/1990; art. 18 D.Lgs. 241/1997; circolare INPS annuale sui contributi IVS commercianti";
  push({ kind: "inps_fissi", nominal: iso(Y, 2, 16), title: `INPS Commercianti - contributi fissi ${prev}, 4a rata`, basis: inpsBasis, ref: prev, part: 4 });
  push({ kind: "inps_fissi", nominal: iso(Y, 5, 16), title: `INPS Commercianti - contributi fissi ${Y}, 1a rata`, basis: inpsBasis, ref: Y, part: 1 });
  push({ kind: "inps_fissi", nominal: iso(Y, 8, 20), title: `INPS Commercianti - contributi fissi ${Y}, 2a rata`, basis: inpsBasis, ref: Y, part: 2 });
  push({ kind: "inps_fissi", nominal: iso(Y, 11, 16), title: `INPS Commercianti - contributi fissi ${Y}, 3a rata`, basis: inpsBasis, ref: Y, part: 3 });
  const eccBasis = `${inpsBasis}; termini delle imposte sui redditi (art. 17 DPR 435/2001)`;
  push({ kind: "inps_eccedenza_saldo", nominal: iso(Y, 6, 30), title: `INPS Commercianti - saldo contributi eccedenti il minimale ${prev}`, basis: eccBasis, ref: prev, part: null });
  push({ kind: "inps_eccedenza_acconto1", nominal: iso(Y, 6, 30), title: `INPS Commercianti - primo acconto eccedenza ${Y}`, basis: eccBasis, ref: Y, part: 1 });
  push({ kind: "inps_eccedenza_acconto2", nominal: iso(Y, 11, 30), title: `INPS Commercianti - secondo acconto eccedenza ${Y}`, basis: eccBasis, ref: Y, part: 2 });
  if (opts.regime === "forfettario" && opts.inpsReduction35) {
    push({
      kind: "inps_riduzione_domanda",
      nominal: iso(Y, 2, 28),
      title: `INPS - domanda riduzione contributiva 35% (forfettari) per il ${Y}`,
      basis: "art. 1, commi 76-84, L. 190/2014",
      ref: Y,
      part: null,
    });
  }

  // Imposte sui redditi: saldo Vorjahr + 1. Acconto am 30.06., 2. Acconto am 30.11.
  const incomeBasis = "art. 17 DPR 435/2001; L. 97/1977 (acconti); proroga di 30 giorni con maggiorazione 0,40% (art. 17, c. 2, DPR 435/2001)";
  if (opts.regime === "forfettario") {
    const basis = `art. 1, commi 54-89, L. 190/2014 (regime forfettario); ${incomeBasis}`;
    push({ kind: "imposta_sostitutiva_saldo", nominal: iso(Y, 6, 30), title: `Imposta sostitutiva forfettario - saldo ${prev}`, basis, ref: prev, part: null });
    push({ kind: "imposta_sostitutiva_acconto1", nominal: iso(Y, 6, 30), title: `Imposta sostitutiva forfettario - primo acconto ${Y}`, basis, ref: Y, part: 1 });
    push({ kind: "imposta_sostitutiva_acconto2", nominal: iso(Y, 11, 30), title: `Imposta sostitutiva forfettario - secondo acconto ${Y}`, basis, ref: Y, part: 2 });
  } else {
    const basis = `DPR 917/1986 (TUIR); ${incomeBasis}`;
    push({ kind: "irpef_saldo", nominal: iso(Y, 6, 30), title: `IRPEF - saldo ${prev}`, basis, ref: prev, part: null });
    push({ kind: "irpef_acconto1", nominal: iso(Y, 6, 30), title: `IRPEF - primo acconto ${Y}`, basis, ref: Y, part: 1 });
    push({ kind: "irpef_acconto2", nominal: iso(Y, 11, 30), title: `IRPEF - secondo acconto ${Y}`, basis, ref: Y, part: 2 });
  }
  push({
    kind: "dichiarazione_redditi",
    nominal: iso(Y, 10, 31),
    title: `Dichiarazione dei redditi (Modello Redditi PF) ${prev}`,
    basis: "art. 2 DPR 322/1998",
    ref: prev,
    part: null,
  });

  // Imposta di bollo auf elektronische Rechnungen: quartalsweise.
  const bolloBasis = "art. 6 DM 17 giugno 2014, come modificato dal DM 4 dicembre 2020; art. 17 DL 124/2019";
  push({ kind: "bollo_efatture", nominal: iso(Y, 2, lastDay(Y, 2)), title: `Imposta di bollo fatture elettroniche - ${QUARTER_LABEL[4]} trimestre ${prev}`, basis: bolloBasis, ref: prev, part: 4 });
  push({ kind: "bollo_efatture", nominal: iso(Y, 5, 31), title: `Imposta di bollo fatture elettroniche - ${QUARTER_LABEL[1]} trimestre ${Y}`, basis: bolloBasis, ref: Y, part: 1 });
  push({ kind: "bollo_efatture", nominal: iso(Y, 9, 30), title: `Imposta di bollo fatture elettroniche - ${QUARTER_LABEL[2]} trimestre ${Y}`, basis: bolloBasis, ref: Y, part: 2 });
  push({ kind: "bollo_efatture", nominal: iso(Y, 11, 30), title: `Imposta di bollo fatture elettroniche - ${QUARTER_LABEL[3]} trimestre ${Y}`, basis: bolloBasis, ref: Y, part: 3 });

  // OSS: Erklaerung und Zahlung bis Ende des Folgemonats nach Quartalsende (ohne Verschiebung).
  if (opts.ossRegistered) {
    const basis = "art. 74-quinquies e 74-sexies DPR 633/1972; art. 369-septies e 369-octies Direttiva 2006/112/CE";
    push({ kind: "oss_dichiarazione", nominal: iso(Y, 1, 31), title: `OSS - dichiarazione e versamento ${QUARTER_LABEL[4]} trimestre ${prev}`, basis, ref: prev, part: 4, shift: false });
    push({ kind: "oss_dichiarazione", nominal: iso(Y, 4, 30), title: `OSS - dichiarazione e versamento ${QUARTER_LABEL[1]} trimestre ${Y}`, basis, ref: Y, part: 1, shift: false });
    push({ kind: "oss_dichiarazione", nominal: iso(Y, 7, 31), title: `OSS - dichiarazione e versamento ${QUARTER_LABEL[2]} trimestre ${Y}`, basis, ref: Y, part: 2, shift: false });
    push({ kind: "oss_dichiarazione", nominal: iso(Y, 10, 31), title: `OSS - dichiarazione e versamento ${QUARTER_LABEL[3]} trimestre ${Y}`, basis, ref: Y, part: 3, shift: false });
  }

  // Esterometro: seit 2022 ueber SdI (TD17/TD18/TD19 bzw. Ausgangsrechnungen), Frist 15. des Folgemonats.
  if (opts.crossBorderReporting) {
    const basis = "art. 1, comma 3-bis, D.Lgs. 127/2015 (come modificato dalla L. 178/2020)";
    for (let m = 1; m <= 12; m++) {
      const refYear = m === 1 ? prev : Y;
      const refMonth = m === 1 ? 12 : m - 1;
      push({ kind: "esterometro", nominal: iso(Y, m, 15), title: `Esterometro (SdI) - operazioni transfrontaliere ${MONTHS_IT[refMonth]} ${refYear}`, basis, ref: refYear, part: refMonth });
    }
  }

  // IVA (nur regime ordinario).
  if (opts.regime === "ordinario") {
    push({ kind: "dichiarazione_iva", nominal: iso(Y, 4, 30), title: `Dichiarazione IVA annuale ${prev}`, basis: "art. 8 DPR 322/1998", ref: prev, part: null });
    if (opts.ivaPeriodicity) {
      push({ kind: "iva_saldo_annuale", nominal: iso(Y, 3, 16), title: `IVA - saldo annuale ${prev}`, basis: "art. 6 DPR 542/1999; art. 7 DPR 542/1999 (trimestrali)", ref: prev, part: null });
      push({ kind: "iva_acconto", nominal: iso(Y, 12, 27), title: `IVA - acconto ${Y}`, basis: "art. 6 L. 405/1990", ref: Y, part: null });
      const lipeBasis = "art. 21-bis DL 78/2010";
      push({ kind: "lipe", nominal: iso(Y, 2, lastDay(Y, 2)), title: `Comunicazione liquidazioni periodiche IVA - ${QUARTER_LABEL[4]} trimestre ${prev}`, basis: lipeBasis, ref: prev, part: 4 });
      push({ kind: "lipe", nominal: iso(Y, 5, 31), title: `Comunicazione liquidazioni periodiche IVA - ${QUARTER_LABEL[1]} trimestre ${Y}`, basis: lipeBasis, ref: Y, part: 1 });
      push({ kind: "lipe", nominal: iso(Y, 9, 16), title: `Comunicazione liquidazioni periodiche IVA - ${QUARTER_LABEL[2]} trimestre ${Y}`, basis: lipeBasis, ref: Y, part: 2 });
      push({ kind: "lipe", nominal: iso(Y, 11, 30), title: `Comunicazione liquidazioni periodiche IVA - ${QUARTER_LABEL[3]} trimestre ${Y}`, basis: lipeBasis, ref: Y, part: 3 });
      if (opts.ivaPeriodicity === "monthly") {
        const basis = "art. 1 DPR 100/1998";
        for (let m = 1; m <= 12; m++) {
          const refYear = m === 1 ? prev : Y;
          const refMonth = m === 1 ? 12 : m - 1;
          push({ kind: "iva_liquidazione", nominal: iso(Y, m, 16), title: `IVA - liquidazione mensile ${MONTHS_IT[refMonth]} ${refYear}`, basis, ref: refYear, part: refMonth });
        }
      } else {
        const basis = "art. 7 DPR 542/1999 (maggiorazione interessi 1%)";
        push({ kind: "iva_liquidazione", nominal: iso(Y, 5, 16), title: `IVA - liquidazione trimestrale ${QUARTER_LABEL[1]} trimestre ${Y}`, basis, ref: Y, part: 1 });
        push({ kind: "iva_liquidazione", nominal: iso(Y, 8, 20), title: `IVA - liquidazione trimestrale ${QUARTER_LABEL[2]} trimestre ${Y}`, basis, ref: Y, part: 2 });
        push({ kind: "iva_liquidazione", nominal: iso(Y, 11, 16), title: `IVA - liquidazione trimestrale ${QUARTER_LABEL[3]} trimestre ${Y}`, basis, ref: Y, part: 3 });
      }
    }
  }

  return drafts
    .map((d) => {
      const payable = PAYABLE_KINDS.has(d.kind);
      const dueDate = shiftDueDate(d.nominal, { payment: payable, shift: d.shift ?? true });
      return {
        kind: d.kind,
        dueDate,
        nominalDate: d.nominal,
        title: d.title,
        description: `Riferimento normativo / Rechtsgrundlage: ${d.basis}. ${CONFIRM_NOTE}`,
        dedupeKey: `${d.kind}:${d.ref}:${d.part ?? 0}`,
        referenceYear: d.ref,
        referencePart: d.part,
        payable,
      };
    })
    .sort((a, b) => (a.dueDate === b.dueDate ? a.kind.localeCompare(b.kind) : a.dueDate.localeCompare(b.dueDate)));
}
