import "server-only";
import { and, asc, desc, eq, gte, inArray, lte } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { f24Drafts, taxDeadlines, type F24Line } from "@/db/schema";
import { percentOf } from "@/lib/money";
import { getEInvoiceBollo, getVatSummary } from "@/server/accounting";
import { writeAudit } from "@/server/auth/audit";
import { DomainError, type TaxCenterModule } from "@/server/contracts";
import { getSettings } from "@/server/settings";
import { PAYABLE_KINDS } from "./calendar";
import { paidF24Lines } from "./paid";
import { getTaxCenterConfig } from "./config";
import type { ActorRef } from "./deadlines";
import { computeInps, estimateTaxReserve } from "./estimates";

/**
 * F24-Vorbereitung. Erzeugt ausschliesslich ENTWUERFE aus Schaetzungen: keine Zahlung, keine Uebermittlung an
 * Agenzia delle Entrate, INPS oder eine Bank. Ablauf: draft -> approved_by_owner (Freigabe durch den Eigentuemer)
 * -> paid_externally (der Eigentuemer hat selbst ueber Homebanking/Intermediario gezahlt und traegt das ein).
 *
 * Codici tributo (vom Commercialista zu bestaetigen):
 * - Imposta sostitutiva forfettario: 1790 primo acconto, 1791 secondo acconto, 1792 saldo.
 * - IRPEF: 4033 primo acconto, 4034 secondo acconto, 4001 saldo.
 * - INPS Commercianti (Sezione INPS, causale): CF contributi fissi, CP contributi eccedenti il minimale.
 * - IVA: 6001-6012 mensile, 6031-6033 trimestrale, 6099 saldo annuale, 6013/6035 acconto.
 * - Imposta di bollo fatture elettroniche: 2521-2524 (I-IV trimestre).
 */

export const F24_CODES = {
  forfettario: { saldo: "1792", acconto1: "1790", acconto2: "1791" },
  ordinario: { saldo: "4001", acconto1: "4033", acconto2: "4034" },
  inps: { fixed: "CF", percentage: "CP" },
  iva: { annual: "6099", accontoMonthly: "6013", accontoQuarterly: "6035" },
  bollo: ["2521", "2522", "2523", "2524"],
} as const;

/** Anteil der Acconti nach Methode "storico" (100 % der Vorjahressteuer): forfettario 50/50, ordinario 40/60. */
export const ACCONTO_SPLIT_BP = { forfettario: [5000, 5000], ordinario: [4000, 6000] } as const;

export type F24DraftView = typeof f24Drafts.$inferSelect;

const periodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Zeitraum im Format YYYY-MM");

const pad2 = (n: number): string => String(n).padStart(2, "0");
const monthStart = (y: number, m: number): Date => new Date(`${y}-${pad2(m)}-01T12:00:00Z`);
const monthEnd = (y: number, m: number): Date => new Date(Date.UTC(y, m, 0, 12));

const paidLines = paidF24Lines;

/**
 * Laufende IVA-Liquidation innerhalb eines Jahres: Ein Guthaben (Saldo < 0) wird auf die folgenden Zeitraeume
 * vorgetragen statt verworfen. Liefert die Zahllast des letzten Zeitraums nach Verrechnung und das Restguthaben.
 * Das Guthaben aus der Jahreserklaerung des Vorjahres ist nicht enthalten (nur als Hinweis gefuehrt).
 */
export function liquidateVat(balances: number[]): { dueCents: number; carriedCreditCents: number; usedCreditCents: number } {
  let credit = 0;
  let due = 0;
  let used = 0;
  balances.forEach((balance, i) => {
    const net = balance - credit;
    const last = i === balances.length - 1;
    if (last) {
      due = Math.max(0, net);
      used = balance > 0 ? Math.min(balance, credit) : 0;
    }
    credit = net < 0 ? -net : 0;
  });
  return { dueCents: due, carriedCreditCents: credit, usedCreditCents: used };
}

type Plan = { lines: F24Line[]; notes: string[] };

async function planFor(year: number, month: number): Promise<Plan> {
  const settings = await getSettings();
  const config = await getTaxCenterConfig();
  const regime = settings.tax.regime;
  const lines: F24Line[] = [];
  const notes: string[] = ["estimate_no_payment_no_transmission", "codes_confirm_commercialista"];
  const omit = (code: string): void => {
    notes.push(`omitted_unknown_amount:${code}`);
  };
  const add = (line: F24Line): void => {
    if (line.debitCents > 0) lines.push(line);
    else notes.push(`no_amount_due:${line.taxCode}`);
  };
  /** Saldo: negativer Betrag (Ueberzahlung) wird als Guthaben (Compensazione) desselben Codes/Bezugsjahrs gefuehrt. */
  const addSaldo = (line: F24Line): void => {
    if (line.debitCents < 0) {
      lines.push({ ...line, debitCents: 0, creditCents: -line.debitCents, description: `${line.description}_credit` });
      if (!notes.includes("compensazione_confirm_commercialista")) notes.push("compensazione_confirm_commercialista");
    } else add(line);
  };
  /** IVA einer Liquidation mit Vortrag der Guthaben frueherer Zeitraeume desselben Jahres. */
  const addVat = (line: Omit<F24Line, "debitCents" | "creditCents">, balances: number[], interestBp: number): void => {
    const { dueCents, carriedCreditCents, usedCreditCents } = liquidateVat(balances);
    if (usedCreditCents > 0) notes.push(`iva_credit_used:${usedCreditCents}`);
    if (carriedCreditCents > 0) notes.push(`iva_credit_carried:${carriedCreditCents}`);
    add({ ...line, debitCents: dueCents > 0 && interestBp > 0 ? dueCents + percentOf(dueCents, interestBp) : dueCents, creditCents: 0 });
  };
  const prev = year - 1;
  const codes = F24_CODES[regime];
  const split = ACCONTO_SPLIT_BP[regime];

  // Einkommensteuer (Saldo + Acconti, Methode storico).
  if (month === 6 || month === 11) {
    const previous = await estimateTaxReserve(prev);
    const base = previous.amountCents;
    if (month === 6) {
      if (base === null) omit(codes.saldo);
      else {
        const paid = await paidLines([codes.acconto1, codes.acconto2], prev);
        if (paid === 0) notes.push(`saldo_without_recorded_acconti:${prev}`);
        addSaldo({ section: "erario", taxCode: codes.saldo, installment: null, referenceYear: String(prev), debitCents: base - paid, creditCents: 0, description: "saldo" });
      }
      if (base === null) omit(codes.acconto1);
      else add({ section: "erario", taxCode: codes.acconto1, installment: null, referenceYear: String(year), debitCents: percentOf(base, split[0]), creditCents: 0, description: "acconto1" });
    } else if (base === null) omit(codes.acconto2);
    else add({ section: "erario", taxCode: codes.acconto2, installment: null, referenceYear: String(year), debitCents: percentOf(base, split[1]), creditCents: 0, description: "acconto2" });
  }

  // INPS: Fixbeitraege (vier Raten) und Beitraege auf das Einkommen ueber dem Minimale.
  const fixedPart = month === 5 ? 1 : month === 8 ? 2 : month === 11 ? 3 : month === 2 ? 4 : null;
  if (fixedPart !== null) {
    const refYear = fixedPart === 4 ? prev : year;
    const inps = await computeInps(refYear, config);
    if (inps.fixedCents === null) omit(F24_CODES.inps.fixed);
    else {
      const quarter = Math.floor(inps.fixedCents / 4);
      const amount = fixedPart === 4 ? inps.fixedCents - 3 * quarter : quarter;
      add({ section: "inps", taxCode: F24_CODES.inps.fixed, installment: `${fixedPart}`, referenceYear: String(refYear), debitCents: amount, creditCents: 0, description: "inps_fixed" });
    }
    notes.push("inps_sede_matricola_required");
  }
  if (month === 6 || month === 11) {
    const inpsPrev = await computeInps(prev, config);
    const base = inpsPrev.percentageCents;
    if (month === 6) {
      if (base === null) omit(F24_CODES.inps.percentage);
      else {
        const paid = await paidLines([F24_CODES.inps.percentage], prev);
        addSaldo({ section: "inps", taxCode: F24_CODES.inps.percentage, installment: "saldo", referenceYear: String(prev), debitCents: base - paid, creditCents: 0, description: "inps_percentage_saldo" });
        add({ section: "inps", taxCode: F24_CODES.inps.percentage, installment: "1", referenceYear: String(year), debitCents: percentOf(base, 5000), creditCents: 0, description: "inps_percentage_acconto1" });
      }
    } else if (base === null) omit(F24_CODES.inps.percentage);
    else add({ section: "inps", taxCode: F24_CODES.inps.percentage, installment: "2", referenceYear: String(year), debitCents: percentOf(base, 5000), creditCents: 0, description: "inps_percentage_acconto2" });
    if (!notes.includes("inps_sede_matricola_required")) notes.push("inps_sede_matricola_required");
  }

  // IVA (nur regime ordinario mit festgelegter Periodizitaet).
  if (regime === "ordinario") {
    if (config.ivaPeriodicity === null) {
      notes.push("iva_periodicity_missing");
    } else if (config.ivaPeriodicity === "monthly") {
      const refYear = month === 1 ? prev : year;
      const refMonth = month === 1 ? 12 : month - 1;
      const vat = await getVatSummary(monthStart(refYear, 1), monthEnd(refYear, refMonth));
      addVat({ section: "erario", taxCode: `60${pad2(refMonth)}`, installment: null, referenceYear: String(refYear), description: "iva_monthly" }, vat.months.map((m) => m.balanceCents), 0);
      if (refMonth === 1) notes.push("iva_prior_year_credit_from_declaration");
      if (month === 3) omit(F24_CODES.iva.annual);
      if (month === 12) {
        const dec = await getVatSummary(monthStart(prev, 12), monthEnd(prev, 12));
        add({ section: "erario", taxCode: F24_CODES.iva.accontoMonthly, installment: null, referenceYear: String(year), debitCents: percentOf(dec.balanceCents, 8800), creditCents: 0, description: "iva_acconto" });
      }
    } else {
      const quarter = month === 5 ? 1 : month === 8 ? 2 : month === 11 ? 3 : null;
      if (quarter !== null) {
        const vat = await getVatSummary(monthStart(year, 1), monthEnd(year, quarter * 3));
        addVat({ section: "erario", taxCode: `603${quarter}`, installment: null, referenceYear: String(year), description: "iva_quarterly" }, vat.quarters.map((q) => q.balanceCents), 100);
        if (quarter === 1) notes.push("iva_prior_year_credit_from_declaration");
      }
      if (month === 3) {
        const q4 = await getVatSummary(monthStart(prev, 1), monthEnd(prev, 12));
        addVat({ section: "erario", taxCode: F24_CODES.iva.annual, installment: null, referenceYear: String(prev), description: "iva_annual_q4_only" }, q4.quarters.map((q) => q.balanceCents), 100);
        notes.push("iva_annual_from_declaration");
      }
      if (month === 12) {
        const q4 = await getVatSummary(monthStart(prev, 10), monthEnd(prev, 12));
        add({ section: "erario", taxCode: F24_CODES.iva.accontoQuarterly, installment: null, referenceYear: String(year), debitCents: percentOf(q4.balanceCents, 8800), creditCents: 0, description: "iva_acconto" });
      }
    }
  }

  // Imposta di bollo auf elektronische Rechnungen.
  const bolloQuarter = month === 5 ? 1 : month === 9 ? 2 : month === 11 ? 3 : month === 2 ? 4 : null;
  if (bolloQuarter !== null) {
    const refYear = bolloQuarter === 4 ? prev : year;
    const bollo = await getEInvoiceBollo(refYear, bolloQuarter);
    if (bollo.bolloCents > 0) {
      lines.push({
        section: "erario",
        taxCode: F24_CODES.bollo[bolloQuarter - 1] ?? "2521",
        installment: null,
        referenceYear: String(refYear),
        debitCents: bollo.bolloCents,
        creditCents: 0,
        description: "bollo",
      });
      notes.push("bollo_small_amount_rule");
    }
  }
  return { lines, notes };
}

/** F24-Entwurf fuer einen Monat ("YYYY-MM"). Ein vorhandener Entwurf (Status draft) wird neu berechnet. */
export const prepareF24: TaxCenterModule["prepareF24"] = async (period, actorId) => {
  const p = periodSchema.safeParse(period);
  if (!p.success) throw new DomainError("invalid_input", "Zeitraum im Format YYYY-MM", { period });
  const actor = z.uuid().safeParse(actorId);
  if (!actor.success) throw new DomainError("invalid_input", "Ungueltiger Akteur");
  const year = Number(p.data.slice(0, 4));
  const month = Number(p.data.slice(5, 7));
  const plan = await planFor(year, month);
  if (plan.lines.length === 0 && !plan.notes.some((n) => n.startsWith("omitted_unknown_amount:"))) {
    throw new DomainError("invalid_period", "Fuer diesen Monat sind keine F24-Zahlungen vorgesehen", { period: p.data });
  }
  // Guthaben (Compensazione) mindern die Zahllast; ein F24 wird nie negativ (Rest bleibt als Guthaben bestehen).
  const netCents = plan.lines.reduce((s, l) => s + l.debitCents - l.creditCents, 0);
  const totalCents = Math.max(0, netCents);
  if (netCents < 0) plan.notes.push(`credit_remaining:${-netCents}`);
  const from = `${p.data}-01`;
  const to = `${p.data}-${pad2(new Date(Date.UTC(year, month, 0)).getUTCDate())}`;
  const db = await getDb();
  const draftId = await db.transaction(async (tx) => {
    const deadlines = await tx
      .select()
      .from(taxDeadlines)
      .where(and(gte(taxDeadlines.dueDate, from), lte(taxDeadlines.dueDate, to)))
      .orderBy(asc(taxDeadlines.dueDate));
    const linked = deadlines.find((d) => PAYABLE_KINDS.has(d.kind as never)) ?? null;
    const existing = await tx.select().from(f24Drafts).where(eq(f24Drafts.period, p.data)).orderBy(desc(f24Drafts.createdAt)).for("update");
    const locked = existing.find((d) => d.status !== "draft");
    if (locked) throw new DomainError("f24_not_editable", "Fuer diesen Zeitraum gibt es bereits einen freigegebenen F24-Entwurf", { draftId: locked.id });
    const notes = plan.notes.join("\n");
    let id: string;
    const current = existing[0];
    if (current) {
      await tx
        .update(f24Drafts)
        .set({ lines: plan.lines, totalCents, notes, dueDate: linked?.dueDate ?? null, taxDeadlineId: linked?.id ?? null, updatedAt: new Date() })
        .where(eq(f24Drafts.id, current.id));
      id = current.id;
    } else {
      const [row] = await tx
        .insert(f24Drafts)
        .values({ period: p.data, lines: plan.lines, totalCents, notes, dueDate: linked?.dueDate ?? null, taxDeadlineId: linked?.id ?? null })
        .returning({ id: f24Drafts.id });
      if (!row) throw new DomainError("conflict", "F24-Entwurf konnte nicht angelegt werden");
      id = row.id;
    }
    const payableIds = deadlines.filter((d) => PAYABLE_KINDS.has(d.kind as never) && d.status === "open").map((d) => d.id);
    if (payableIds.length > 0) await tx.update(taxDeadlines).set({ status: "prepared", updatedAt: new Date() }).where(inArray(taxDeadlines.id, payableIds));
    await writeAudit({ action: "tax.f24.prepared", entity: "f24_draft", entityId: id, data: { period: p.data, totalCents, lines: plan.lines.length }, actorId: actor.data }, tx);
    return id;
  });
  return { draftId, lines: plan.lines, totalCents, estimate: true };
};

/** Freigabe durch den Eigentuemer (der Aufrufer prueft die Rolle owner). Nur aus Status draft. */
export async function approveF24(draftId: string, actor: ActorRef): Promise<F24DraftView> {
  const id = z.uuid().safeParse(draftId);
  if (!id.success) throw new DomainError("f24_draft_not_found", "F24-Entwurf nicht gefunden");
  const actorId = z.uuid().parse(actor.id);
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [draft] = await tx.select().from(f24Drafts).where(eq(f24Drafts.id, id.data)).for("update");
    if (!draft) throw new DomainError("f24_draft_not_found", "F24-Entwurf nicht gefunden");
    if (draft.status !== "draft") throw new DomainError("f24_not_editable", "Nur Entwuerfe koennen freigegeben werden");
    if (draft.lines.length === 0) throw new DomainError("f24_not_editable", "Entwurf ohne Zeilen kann nicht freigegeben werden");
    const now = new Date();
    const [row] = await tx.update(f24Drafts).set({ status: "approved_by_owner", approvedBy: actorId, approvedAt: now, updatedAt: now }).where(eq(f24Drafts.id, draft.id)).returning();
    if (!row) throw new DomainError("f24_draft_not_found", "F24-Entwurf nicht gefunden");
    await writeAudit(
      { action: "tax.f24.approved", entity: "f24_draft", entityId: row.id, data: { period: row.period, totalCents: row.totalCents }, actorId, actorEmail: actor.email ?? null, ip: actor.ip ?? null },
      tx,
    );
    return row;
  });
}

const paidSchema = z.object({ paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), note: z.string().trim().max(500).optional() });

/**
 * Vermerk "extern bezahlt" (z. B. ueber Homebanking). Es wird nichts gezahlt; nur aus approved_by_owner.
 * Die verknuepfte Frist wird auf "paid" gesetzt.
 */
export async function markF24PaidExternally(draftId: string, input: z.input<typeof paidSchema>, actor: ActorRef): Promise<F24DraftView> {
  const id = z.uuid().safeParse(draftId);
  if (!id.success) throw new DomainError("f24_draft_not_found", "F24-Entwurf nicht gefunden");
  const data = paidSchema.safeParse(input);
  if (!data.success) throw new DomainError("invalid_input", z.prettifyError(data.error));
  const actorId = z.uuid().parse(actor.id);
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [draft] = await tx.select().from(f24Drafts).where(eq(f24Drafts.id, id.data)).for("update");
    if (!draft) throw new DomainError("f24_draft_not_found", "F24-Entwurf nicht gefunden");
    if (draft.status !== "approved_by_owner") throw new DomainError("invalid_transition", "Nur freigegebene Entwuerfe koennen als bezahlt vermerkt werden");
    const paidAt = data.data.paidAt ? new Date(`${data.data.paidAt}T12:00:00Z`) : new Date();
    const notes = data.data.note ? `${draft.notes ?? ""}\npaid_note:${data.data.note}`.trim() : draft.notes;
    const [row] = await tx.update(f24Drafts).set({ status: "paid_externally", paidAt, notes, updatedAt: new Date() }).where(eq(f24Drafts.id, draft.id)).returning();
    if (!row) throw new DomainError("f24_draft_not_found", "F24-Entwurf nicht gefunden");
    if (draft.taxDeadlineId) await tx.update(taxDeadlines).set({ status: "paid", updatedAt: new Date() }).where(eq(taxDeadlines.id, draft.taxDeadlineId));
    await writeAudit(
      {
        action: "tax.f24.paid_externally",
        entity: "f24_draft",
        entityId: row.id,
        data: { period: row.period, totalCents: row.totalCents, paidAt: paidAt.toISOString() },
        actorId,
        actorEmail: actor.email ?? null,
        ip: actor.ip ?? null,
      },
      tx,
    );
    return row;
  });
}

export async function listF24Drafts(): Promise<F24DraftView[]> {
  const db = await getDb();
  return db.select().from(f24Drafts).orderBy(desc(f24Drafts.period), desc(f24Drafts.createdAt)).limit(200);
}

export async function getF24Draft(draftId: string): Promise<F24DraftView | null> {
  const id = z.uuid().safeParse(draftId);
  if (!id.success) return null;
  const db = await getDb();
  const [row] = await db.select().from(f24Drafts).where(eq(f24Drafts.id, id.data));
  return row ?? null;
}
