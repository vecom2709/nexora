"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { requireAnyPermission, requirePermission } from "@/server/auth";
import { currentIpOrNull, writeAudit } from "@/server/auth/audit";
import { createFaqEntry, deleteFaqEntry, FAQ_LOCALES, parseKeywordList, searchFaq, updateFaqEntry } from "@/server/assistant";
import {
  addMessage,
  assignTicket,
  refundReturnRequest,
  RETURN_STATUSES,
  setReturnStatus,
  setTicketPriority,
  setTicketStatus,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
} from "@/server/service";
import { SERVICE_ADMIN_ROUTES } from "./routes";

/**
 * Server Actions der Verwaltung (Kundenservice, Retouren, FAQ). Jede Action prueft die Berechtigung
 * (service.write; Erstattungen zusaetzlich refunds.create), validiert mit zod und schreibt einen Audit-Eintrag.
 */

type State<T = null> = ActionResult<T> | null;

function text(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

const uuid = z.uuid();

/* ------------------------------------------------------------------ */
/* Tickets                                                             */
/* ------------------------------------------------------------------ */

const replySchema = z.object({ ticketId: uuid, body: z.string().trim().min(1).max(5000), internal: z.boolean() });

export async function adminReplyTicketAction(_previous: State, formData: FormData): Promise<ActionResult<null>> {
  return runAction(
    async () => {
      const actor = await requirePermission("service.write");
      const input = replySchema.parse({ ticketId: text(formData, "ticketId"), body: text(formData, "body"), internal: text(formData, "internal") === "on" });
      const { messageId } = await addMessage({ ticketId: input.ticketId, authorType: "staff", authorId: actor.id, body: input.body, internal: input.internal });
      await writeAudit({
        action: input.internal ? "service.ticket_note_added" : "service.ticket_replied",
        entity: "support_ticket",
        entityId: input.ticketId,
        data: { messageId },
        actorId: actor.id,
        actorEmail: actor.email,
        ip: await currentIpOrNull(),
      });
      revalidatePath(SERVICE_ADMIN_ROUTES.ticket(input.ticketId));
      return null;
    },
    { exposeMessage: true },
  );
}

export async function adminSetTicketStatusAction(_previous: State, formData: FormData): Promise<ActionResult<null>> {
  return runAction(
    async () => {
      const actor = await requirePermission("service.write");
      const input = z.object({ ticketId: uuid, status: z.enum(TICKET_STATUSES) }).parse({ ticketId: text(formData, "ticketId"), status: text(formData, "status") });
      await setTicketStatus(input.ticketId, input.status, actor.id);
      await writeAudit({ action: "service.ticket_status_changed", entity: "support_ticket", entityId: input.ticketId, data: { status: input.status }, actorId: actor.id, actorEmail: actor.email, ip: await currentIpOrNull() });
      revalidatePath(SERVICE_ADMIN_ROUTES.ticket(input.ticketId));
      return null;
    },
    { exposeMessage: true },
  );
}

export async function adminAssignTicketAction(_previous: State, formData: FormData): Promise<ActionResult<null>> {
  return runAction(
    async () => {
      const actor = await requirePermission("service.write");
      const input = z
        .object({ ticketId: uuid, assigneeId: z.union([z.literal(""), uuid]) })
        .parse({ ticketId: text(formData, "ticketId"), assigneeId: text(formData, "assigneeId") });
      await assignTicket(input.ticketId, input.assigneeId || null, actor.id);
      await writeAudit({ action: "service.ticket_assigned", entity: "support_ticket", entityId: input.ticketId, data: { assigneeId: input.assigneeId || null }, actorId: actor.id, actorEmail: actor.email, ip: await currentIpOrNull() });
      revalidatePath(SERVICE_ADMIN_ROUTES.ticket(input.ticketId));
      return null;
    },
    { exposeMessage: true },
  );
}

export async function adminSetTicketPriorityAction(_previous: State, formData: FormData): Promise<ActionResult<null>> {
  return runAction(
    async () => {
      const actor = await requirePermission("service.write");
      const input = z.object({ ticketId: uuid, priority: z.enum(TICKET_PRIORITIES) }).parse({ ticketId: text(formData, "ticketId"), priority: text(formData, "priority") });
      await setTicketPriority(input.ticketId, input.priority);
      await writeAudit({ action: "service.ticket_priority_changed", entity: "support_ticket", entityId: input.ticketId, data: { priority: input.priority }, actorId: actor.id, actorEmail: actor.email, ip: await currentIpOrNull() });
      revalidatePath(SERVICE_ADMIN_ROUTES.ticket(input.ticketId));
      return null;
    },
    { exposeMessage: true },
  );
}

/* ------------------------------------------------------------------ */
/* Retouren                                                            */
/* ------------------------------------------------------------------ */

const returnStatusSchema = z.object({
  returnId: uuid,
  status: z.enum(RETURN_STATUSES),
  staffNote: z.string().trim().max(2000),
  labelUrl: z
    .string()
    .trim()
    .max(2000)
    .refine((value) => value === "" || /^https:\/\//i.test(value), "https"),
});

export async function adminSetReturnStatusAction(_previous: State, formData: FormData): Promise<ActionResult<null>> {
  return runAction(
    async () => {
      const actor = await requirePermission("service.write");
      const input = returnStatusSchema.parse({
        returnId: text(formData, "returnId"),
        status: text(formData, "status"),
        staffNote: text(formData, "staffNote"),
        labelUrl: text(formData, "labelUrl"),
      });
      // "refunded" nur ueber adminRefundReturnAction (mit echter Erstattung).
      if (input.status === "refunded") throw new z.ZodError([{ code: "custom", path: ["status"], message: "refund_via_action", input: input.status }]);
      await setReturnStatus(input.returnId, input.status, actor.id, { staffNote: input.staffNote, labelUrl: input.labelUrl });
      await writeAudit({
        action: "service.return_status_changed",
        entity: "return_request",
        entityId: input.returnId,
        data: { status: input.status, labelUrl: input.labelUrl || null, noteLength: input.staffNote.length },
        actorId: actor.id,
        actorEmail: actor.email,
        ip: await currentIpOrNull(),
      });
      revalidatePath(SERVICE_ADMIN_ROUTES.returnDetail(input.returnId));
      revalidatePath(SERVICE_ADMIN_ROUTES.returns);
      return null;
    },
    { exposeMessage: true },
  );
}

export async function adminRefundReturnAction(_previous: State<{ amountCents: number }>, formData: FormData): Promise<ActionResult<{ amountCents: number }>> {
  return runAction(
    async () => {
      await requireAnyPermission(["service.write"]);
      // Erstattungen sind Geldbewegungen: zusaetzlich refunds.create (Kundenservice-Rollen haben das nicht).
      const actor = await requirePermission("refunds.create");
      const { returnId } = z.object({ returnId: uuid }).parse({ returnId: text(formData, "returnId") });
      const result = await refundReturnRequest(returnId, actor.id);
      await writeAudit({ action: "service.return_refunded", entity: "return_request", entityId: returnId, data: { refundId: result.refundId, amountCents: result.amountCents }, actorId: actor.id, actorEmail: actor.email, ip: await currentIpOrNull() });
      revalidatePath(SERVICE_ADMIN_ROUTES.returnDetail(returnId));
      return { amountCents: result.amountCents };
    },
    { exposeMessage: true },
  );
}

/* ------------------------------------------------------------------ */
/* FAQ                                                                 */
/* ------------------------------------------------------------------ */

const faqSchema = z.object({
  id: z.union([z.literal(""), uuid]),
  locale: z.enum(FAQ_LOCALES),
  question: z.string().trim().min(5).max(300),
  answer: z.string().trim().min(5).max(4000),
  keywords: z.string().max(2000),
  position: z.coerce.number().int().min(0).max(10_000),
  active: z.boolean(),
});

export async function adminSaveFaqAction(_previous: State, formData: FormData): Promise<ActionResult<null>> {
  const result = await runAction(
    async () => {
      const actor = await requirePermission("service.write");
      const input = faqSchema.parse({
        id: text(formData, "id"),
        locale: text(formData, "locale"),
        question: text(formData, "question"),
        answer: text(formData, "answer"),
        keywords: text(formData, "keywords"),
        position: text(formData, "position") || "0",
        active: text(formData, "active") === "on",
      });
      const values = { locale: input.locale, question: input.question, answer: input.answer, keywords: parseKeywordList(input.keywords), position: input.position, active: input.active };
      const entry = input.id ? await updateFaqEntry(input.id, values) : await createFaqEntry(values);
      await writeAudit({ action: input.id ? "assistant.faq_updated" : "assistant.faq_created", entity: "faq_entry", entityId: entry.id, data: { locale: entry.locale, active: entry.active }, actorId: actor.id, actorEmail: actor.email, ip: await currentIpOrNull() });
      revalidatePath(SERVICE_ADMIN_ROUTES.faq);
      return input.id ? null : entry.id;
    },
    { exposeMessage: true },
  );
  if (result.ok && result.data) redirect(SERVICE_ADMIN_ROUTES.faq);
  return result.ok ? { ok: true, data: null } : result;
}

export async function adminDeleteFaqAction(_previous: State, formData: FormData): Promise<ActionResult<null>> {
  const result = await runAction(
    async () => {
      const actor = await requirePermission("service.write");
      const { id } = z.object({ id: uuid }).parse({ id: text(formData, "id") });
      await deleteFaqEntry(id);
      await writeAudit({ action: "assistant.faq_deleted", entity: "faq_entry", entityId: id, actorId: actor.id, actorEmail: actor.email, ip: await currentIpOrNull() });
      revalidatePath(SERVICE_ADMIN_ROUTES.faq);
      return null;
    },
    { exposeMessage: true },
  );
  if (result.ok) redirect(SERVICE_ADMIN_ROUTES.faq);
  return result;
}

export type FaqTestMatch = { id: string; question: string; score: number };

/** Nur lesend: welche FAQ-Eintraege eine Frage treffen wuerde (keine Bestellabfrage, kein Ticket). */
export async function adminTestFaqAction(_previous: State<FaqTestMatch[]>, formData: FormData): Promise<ActionResult<FaqTestMatch[]>> {
  return runAction(
    async () => {
      await requirePermission("service.read");
      const input = z.object({ question: z.string().trim().min(1).max(1000), locale: z.enum(FAQ_LOCALES) }).parse({ question: text(formData, "question"), locale: text(formData, "locale") });
      const matches = await searchFaq(input.question, input.locale, 5);
      return matches.map((m) => ({ id: m.id, question: m.question, score: Math.round(m.score * 100) }));
    },
    { exposeMessage: true },
  );
}
