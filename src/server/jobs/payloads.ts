import { z } from "zod";
import { SUPPORTED_LOCALES } from "@/lib/countries";
import { EMAIL_HEADER_NAMES, type CoreJobType, type EmailTemplate, type ExtensionJobType, type JobPayloads, type JobType } from "@/server/contracts";

const uuid = z.string().uuid();

export const EMAIL_TEMPLATES = [
  "order_confirmation",
  "order_shipped",
  "order_refunded",
  "order_cancelled",
  "invoice_available",
  "password_reset",
  "email_verify",
  "supplier_purchase_order",
  "admin_alert",
  "service_notification",
  "review_request",
  "marketing_confirm",
  "marketing_abandoned_cart",
  "staff_invite",
] as const satisfies readonly EmailTemplate[];

// Stellt sicher, dass kein Vertrags-Template in der Liste fehlt.
type MissingTemplate = Exclude<EmailTemplate, (typeof EMAIL_TEMPLATES)[number]>;
const _allTemplates: MissingTemplate extends never ? true : never = true;
void _allTemplates;

/**
 * Zusaetzliche Kopfzeilen einer Mail: nur die erlaubten Namen, Werte ohne Zeilenumbruch (keine Header-Injection).
 * Gemeinsam genutzt von Job-Nutzdaten und E-Mail-Modul.
 */
export const emailHeadersSchema = z.partialRecord(
  z.enum(EMAIL_HEADER_NAMES),
  z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .refine((value) => !/[\r\n]/.test(value), "Kopfzeile ohne Zeilenumbruch"),
);

/** Grundform der Mail-Nutzdaten; die inhaltliche Pruefung je Template erfolgt im E-Mail-Modul. */
const emailMessageSchema = z.object({
  to: z.string().trim().max(320),
  template: z.enum(EMAIL_TEMPLATES),
  locale: z.enum(SUPPORTED_LOCALES),
  data: z.record(z.string(), z.unknown()),
  entity: z.string().max(100).optional(),
  entityId: z.string().max(200).optional(),
  headers: emailHeadersSchema.optional(),
});

export const JOB_TYPES = [
  "invoice.issue",
  "invoice.credit_note",
  "supplier.create_purchase_orders",
  "supplier.send_purchase_order",
  "supplier.sync_feed",
  "supplier.poll_tracking",
  "payments.sync_fee",
  "orders.cancel_unpaid",
  "email.send",
  "maintenance.cleanup",
  // NEXORA 1.0 (Handler per registerJobHandler, siehe ./registry.ts)
  "pricing.reprice",
  "finder.rescore",
  "compliance.recheck",
  "stripe.sync_balance",
  "stripe.sync_payouts",
  "stripe.sync_disputes",
  "marketing.abandoned_cart",
  "notify.telegram",
  "backup.run",
  "control.daily_check",
] as const satisfies readonly JobType[];

/** Jobtypen mit fest eingebautem Handler (./handlers.ts). */
export const CORE_JOB_TYPES = [
  "invoice.issue",
  "invoice.credit_note",
  "supplier.create_purchase_orders",
  "supplier.send_purchase_order",
  "supplier.sync_feed",
  "supplier.poll_tracking",
  "payments.sync_fee",
  "orders.cancel_unpaid",
  "email.send",
  "maintenance.cleanup",
] as const satisfies readonly CoreJobType[];

/**
 * Erweiterungs-Jobtypen und das Modul, das den Handler registriert. Das Modul muss dafuer in
 * ./extensions.ts eingetragen sein (dort wird es vor der Verarbeitung geladen).
 */
export const EXTENSION_JOB_MODULES = {
  "pricing.reprice": "@/server/pricing",
  "finder.rescore": "@/server/finder",
  "compliance.recheck": "@/server/compliance",
  "stripe.sync_balance": "@/server/stripe-account",
  "stripe.sync_payouts": "@/server/stripe-account",
  "stripe.sync_disputes": "@/server/stripe-account",
  "marketing.abandoned_cart": "@/server/marketing",
  "notify.telegram": "@/server/notify",
  "backup.run": "@/server/ops",
  "control.daily_check": "@/server/control",
} as const satisfies { [K in ExtensionJobType]: string };

type MissingCore = Exclude<CoreJobType, (typeof CORE_JOB_TYPES)[number]>;
const _allCore: MissingCore extends never ? true : never = true;
void _allCore;

export function isCoreJobType(value: string): value is CoreJobType {
  return (CORE_JOB_TYPES as readonly string[]).includes(value);
}

type MissingJobType = Exclude<JobType, (typeof JOB_TYPES)[number]>;
const _allJobTypes: MissingJobType extends never ? true : never = true;
void _allJobTypes;

export const payloadSchemas: { [K in JobType]: z.ZodType<JobPayloads[K]> } = {
  "invoice.issue": z.object({ orderId: uuid }),
  "invoice.credit_note": z.object({ refundId: uuid }),
  "supplier.create_purchase_orders": z.object({ orderId: uuid }),
  "supplier.send_purchase_order": z.object({ purchaseOrderId: uuid }),
  "supplier.sync_feed": z.object({ supplierId: uuid }),
  "supplier.poll_tracking": z.object({ purchaseOrderId: uuid }),
  "payments.sync_fee": z.object({ paymentId: uuid }),
  "orders.cancel_unpaid": z.object({ orderId: uuid }),
  "email.send": emailMessageSchema,
  "maintenance.cleanup": z.record(z.string(), z.never()),
  "pricing.reprice": z.object({ productIds: z.array(uuid).max(10_000).optional(), reason: z.string().max(200).optional() }),
  "finder.rescore": z.object({ supplierId: uuid.optional(), candidateIds: z.array(uuid).max(10_000).optional() }),
  "compliance.recheck": z.object({ productIds: z.array(uuid).max(10_000).optional() }),
  "stripe.sync_balance": z.record(z.string(), z.never()),
  "stripe.sync_payouts": z.object({ since: z.iso.datetime({ offset: true }).optional() }),
  "stripe.sync_disputes": z.object({ since: z.iso.datetime({ offset: true }).optional() }),
  "marketing.abandoned_cart": z.record(z.string(), z.never()),
  "notify.telegram": z.object({
    kind: z.string().min(1).max(100),
    text: z.string().min(1).max(4000),
    data: z.record(z.string(), z.unknown()).optional(),
  }),
  "backup.run": z.object({ kind: z.enum(["database", "files", "full"]), triggeredBy: uuid.nullish() }),
  "control.daily_check": z.object({ date: z.iso.date().optional() }),
};

export function isJobType(value: string): value is JobType {
  return (JOB_TYPES as readonly string[]).includes(value);
}

export const enqueueOptionsSchema = z.object({
  runAt: z.date().optional(),
  dedupeKey: z.string().min(1).max(300).optional(),
  maxAttempts: z.number().int().min(1).max(100).optional(),
});
