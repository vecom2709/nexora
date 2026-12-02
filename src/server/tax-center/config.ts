import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { settings as settingsTable } from "@/db/schema";
import { DomainError } from "@/server/contracts";

/**
 * Parameter des Steuerzentrums mit Jahresstand. Gespeichert als eigener Schluessel "tax_center" in der
 * Tabelle settings (die Shop-Einstellungen unter "shop" bleiben unberuehrt).
 *
 * Bewusst OHNE fest verdrahtete Beitragssaetze oder Steuerstufen: INPS-Mindestbeitrag, Beitragssatz und
 * IRPEF-Stufen aendern sich jaehrlich (INPS-Rundschreiben, Haushaltsgesetz). Der Betreiber bzw. Commercialista
 * traegt sie je Jahr mit Quelle ein; fehlt ein Jahr, ist die Schaetzung "unbekannt".
 */

const KEY = "tax_center";

const inpsYearSchema = z.object({
  /** Reddito minimale (Mindesteinkommen) der Gestione Commercianti in Cent. */
  minimumIncomeCents: z.number().int().min(0),
  /** Jaehrliche Fixbeitraege auf das Mindesteinkommen (contributi fissi) in Cent. */
  fixedContributionCents: z.number().int().min(0),
  /** Beitragssatz auf das Einkommen ueber dem Mindesteinkommen (eccedenza) in Basispunkten. */
  rateBp: z.number().int().min(0).max(10_000),
  /** Beitragsbemessungsgrenze (massimale) in Cent; null = nicht erfasst. */
  maxIncomeCents: z.number().int().min(0).nullable().default(null),
  /** Quelle der Werte, z. B. "Circolare INPS n. ... del ...". Pflicht. */
  source: z.string().trim().min(3).max(300),
});
export type InpsYearParameters = z.infer<typeof inpsYearSchema>;

const irpefYearSchema = z.object({
  /** Stufen aufsteigend; upToCents null = letzte Stufe ohne Obergrenze. */
  brackets: z
    .array(z.object({ upToCents: z.number().int().min(1).nullable(), rateBp: z.number().int().min(0).max(10_000) }))
    .min(1)
    .max(10)
    .superRefine((brackets, ctx) => {
      let previous = 0;
      brackets.forEach((b, i) => {
        const last = i === brackets.length - 1;
        if (b.upToCents === null && !last) ctx.addIssue({ code: "custom", message: "Nur die letzte Stufe darf ohne Obergrenze sein", path: [i] });
        if (b.upToCents !== null && b.upToCents <= previous) ctx.addIssue({ code: "custom", message: "Obergrenzen muessen aufsteigen", path: [i] });
        if (last && b.upToCents !== null) ctx.addIssue({ code: "custom", message: "Die letzte Stufe braucht keine Obergrenze", path: [i] });
        previous = b.upToCents ?? previous;
      });
    }),
  source: z.string().trim().min(3).max(300),
});
export type IrpefYearParameters = z.infer<typeof irpefYearSchema>;

const yearKey = z.string().regex(/^\d{4}$/);

export const taxCenterConfigSchema = z.object({
  /** Periodizitaet der IVA-Liquidation (regime ordinario); null = nicht festgelegt -> keine IVA-Fristen. */
  ivaPeriodicity: z.enum(["monthly", "quarterly"]).nullable().default(null),
  /** Grenzueberschreitende Umsaetze/Einkaeufe (Esterometro ueber SdI) zutreffend. */
  crossBorderReporting: z.boolean().default(false),
  /** Regime forfettario: 35-%-Reduzierung der INPS-Beitraege beantragt (Art. 1 Abs. 77 L. 190/2014). */
  inpsReduction35: z.boolean().default(false),
  inps: z.record(yearKey, inpsYearSchema).default({}),
  irpef: z.record(yearKey, irpefYearSchema).default({}),
});
export type TaxCenterConfig = z.infer<typeof taxCenterConfigSchema>;

function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw new DomainError("invalid_input", z.prettifyError(result.error), { issues: result.error.issues });
  return result.data;
}

export async function getTaxCenterConfig(): Promise<TaxCenterConfig> {
  const db = await getDb();
  const [row] = await db.select().from(settingsTable).where(eq(settingsTable.key, KEY));
  const parsed = taxCenterConfigSchema.safeParse(row?.value ?? {});
  // Ungueltige Altstaende nicht zum Absturz fuehren lassen: dann gilt der Grundzustand (alles unbekannt).
  return parsed.success ? parsed.data : taxCenterConfigSchema.parse({});
}

async function save(next: TaxCenterConfig): Promise<TaxCenterConfig> {
  const value = parse(taxCenterConfigSchema, next);
  const db = await getDb();
  await db
    .insert(settingsTable)
    .values({ key: KEY, value })
    .onConflictDoUpdate({ target: settingsTable.key, set: { value, updatedAt: new Date() } });
  return value;
}

const generalSchema = z.object({
  ivaPeriodicity: z.enum(["monthly", "quarterly"]).nullable().optional(),
  crossBorderReporting: z.boolean().optional(),
  inpsReduction35: z.boolean().optional(),
});

/** Allgemeine Angaben (Periodizitaet, Esterometro, INPS-Reduzierung). Aufrufer prueft tax.prepare. */
export async function updateTaxCenterGeneral(patch: z.input<typeof generalSchema>): Promise<TaxCenterConfig> {
  const data = parse(generalSchema, patch);
  const current = await getTaxCenterConfig();
  return save({
    ...current,
    ivaPeriodicity: data.ivaPeriodicity === undefined ? current.ivaPeriodicity : data.ivaPeriodicity,
    crossBorderReporting: data.crossBorderReporting ?? current.crossBorderReporting,
    inpsReduction35: data.inpsReduction35 ?? current.inpsReduction35,
  });
}

const yearSchema = z.number().int().min(2000).max(2200);

/** INPS-Parameter eines Jahres setzen (null = entfernen). */
export async function setInpsParameters(year: number, params: z.input<typeof inpsYearSchema> | null): Promise<TaxCenterConfig> {
  const y = String(parse(yearSchema, year));
  const current = await getTaxCenterConfig();
  const inps = { ...current.inps };
  if (params === null) delete inps[y];
  else inps[y] = parse(inpsYearSchema, params);
  return save({ ...current, inps });
}

/** IRPEF-Stufen eines Jahres setzen (null = entfernen). */
export async function setIrpefParameters(year: number, params: z.input<typeof irpefYearSchema> | null): Promise<TaxCenterConfig> {
  const y = String(parse(yearSchema, year));
  const current = await getTaxCenterConfig();
  const irpef = { ...current.irpef };
  if (params === null) delete irpef[y];
  else irpef[y] = parse(irpefYearSchema, params);
  return save({ ...current, irpef });
}
