import "server-only";
import nodemailer from "nodemailer";
import { and, count, desc, eq, gte, ilike, lte, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { emailLog } from "@/db/schema";
import { SUPPORTED_LOCALES, countryName, type Locale } from "@/lib/countries";
import { env, type Env } from "@/lib/env";
import { DomainError, type EmailMessage, type EmailModule, type EmailTemplate } from "@/server/contracts";
import { emailHeadersSchema } from "@/server/jobs/payloads";
import { getSettings, type ShopSettings } from "@/server/settings";
import { messagesFor } from "./i18n";
import { renderHtml, renderText, type LayoutInfo } from "./layout";
import { TEMPLATES, type Attachment } from "./templates";

const MAX_ERROR_LENGTH = 2000;
const MAX_SUBJECT_LENGTH = 250;

const TEMPLATE_NAMES = Object.keys(TEMPLATES) as [EmailTemplate, ...EmailTemplate[]];

const messageSchema = z.object({
  to: z.string().trim().max(320),
  template: z.enum(TEMPLATE_NAMES),
  locale: z.enum(SUPPORTED_LOCALES),
  data: z.record(z.string(), z.unknown()),
  entity: z.string().max(100).optional(),
  entityId: z.string().max(200).optional(),
  headers: emailHeadersSchema.optional(),
});
const emailAddress = z.string().email();

export type RenderedEmail = {
  to: string;
  locale: Locale;
  subject: string;
  text: string;
  html: string;
  attachments: Attachment[];
  /** Zusaetzliche Kopfzeilen (nur erlaubte Namen, siehe EMAIL_HEADER_NAMES). */
  headers: Record<string, string>;
};

function log(level: "info" | "error", msg: string, fields: Record<string, unknown>): void {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields });
  if (level === "error") console.error(line);
  else console.info(line);
}

function errorText(err: unknown): string {
  const text = err instanceof DomainError ? `${err.code}: ${err.message}` : err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return text.slice(0, MAX_ERROR_LENGTH);
}

/** Impressumsfuss: Firma, Anschrift, Partita IVA und weitere Pflichtangaben. */
function footerLines(settings: ShopSettings, locale: Locale): string[] {
  const m = messagesFor(locale);
  const { company } = settings;
  const { address } = company;
  const cityLine = [address.postalCode, address.city].filter(Boolean).join(" ") + (address.province ? ` (${address.province})` : "");
  const addressLine = [address.line1, cityLine, address.line1 || cityLine ? countryName(address.country, locale) : ""]
    .filter((part) => part.trim() !== "")
    .join(", ");

  const lines: string[] = [company.legalName || settings.shop.name];
  if (addressLine) lines.push(addressLine);
  const ids: string[] = [];
  if (company.vatNumber) ids.push(`${m.common.vatId} IT${company.vatNumber.replace(/^IT/i, "")}`);
  if (company.codiceFiscale && company.codiceFiscale !== company.vatNumber) ids.push(`${m.common.taxCode} ${company.codiceFiscale}`);
  if (company.reaNumber) ids.push(`REA ${company.reaNumber}`);
  if (ids.length > 0) lines.push(ids.join(" · "));
  const contact = [company.email, company.pec ? `PEC ${company.pec}` : "", company.phone].filter((part) => part.trim() !== "");
  if (contact.length > 0) lines.push(contact.join(" · "));
  if (settings.legal.extraImprint.trim() !== "") lines.push(settings.legal.extraImprint.trim());
  return lines;
}

function parseMessage(message: EmailMessage): z.infer<typeof messageSchema> {
  const parsed = messageSchema.safeParse(message);
  if (!parsed.success) throw new DomainError("email_message_invalid", `Ungueltige E-Mail-Nachricht: ${parsed.error.message}`);
  return parsed.data;
}

/**
 * Empfaenger fuer Systemmeldungen in dieser Reihenfolge: notifications.emailAdmin (eigene Adresse fuer
 * Benachrichtigungen), shop.supportEmail, company.email, zuletzt das uebergebene `to`. Ungueltige Eintraege
 * werden uebersprungen. Gleiche Reihenfolge wie adminEmailRecipient() im Modul notify.
 */
export function adminAlertRecipient(settings: ShopSettings, fallback: string): string {
  for (const candidate of [settings.notifications.emailAdmin, settings.shop.supportEmail, settings.company.email, fallback]) {
    const parsed = emailAddress.safeParse((candidate ?? "").trim());
    if (parsed.success) return parsed.data;
  }
  return "";
}

/** Systemmeldungen gehen an die Shop-Verwaltung; alle anderen an den angegebenen Empfaenger. */
function resolveRecipient(message: z.infer<typeof messageSchema>, settings: ShopSettings): string {
  const to = message.template === "admin_alert" ? adminAlertRecipient(settings, message.to) : message.to;
  const parsed = emailAddress.safeParse(to.trim());
  if (!parsed.success) {
    throw new DomainError(
      "email_recipient_invalid",
      message.template === "admin_alert"
        ? "Kein Empfaenger fuer Systemmeldungen: notifications.emailAdmin, shop.supportEmail bzw. company.email in den Einstellungen fehlt."
        : "Ungueltige Empfaengeradresse.",
      { template: message.template },
    );
  }
  return parsed.data;
}

async function renderParsed(message: z.infer<typeof messageSchema>, settings: ShopSettings, to: string): Promise<RenderedEmail> {
  const rendered = await TEMPLATES[message.template](message.data, { locale: message.locale, settings, appUrl: env().APP_URL });
  const layout: LayoutInfo = {
    locale: rendered.locale,
    shopName: settings.shop.name,
    preheader: rendered.preheader,
    footerLines: footerLines(settings, rendered.locale),
  };
  return {
    to,
    locale: rendered.locale,
    // Zeilenumbrueche haben in einem Betreff nichts verloren (Header-Injection).
    subject: rendered.subject.replace(/[\r\n]+/g, " ").trim().slice(0, MAX_SUBJECT_LENGTH),
    text: renderText(rendered.blocks, layout),
    html: renderHtml(rendered.blocks, layout),
    attachments: rendered.attachments,
    headers: Object.fromEntries(Object.entries(message.headers ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === "string")),
  };
}

/** Rendert eine Nachricht ohne Versand (Vorschau in der Verwaltung, Tests). */
export async function renderEmail(message: EmailMessage): Promise<RenderedEmail> {
  const parsed = parseMessage(message);
  const settings = await getSettings();
  return renderParsed(parsed, settings, resolveRecipient(parsed, settings));
}

/* ------------------------------------------------------------------ */
/* Versand                                                             */
/* ------------------------------------------------------------------ */

type Transporter = ReturnType<typeof nodemailer.createTransport>;
let cachedTransport: { key: string; transporter: Transporter } | null = null;

function getTransport(e: Env): Transporter {
  const key = JSON.stringify([e.SMTP_HOST, e.SMTP_PORT, e.SMTP_USER, e.SMTP_PASSWORD]);
  if (cachedTransport?.key === key) return cachedTransport.transporter;
  const transporter = nodemailer.createTransport({
    host: e.SMTP_HOST,
    port: e.SMTP_PORT,
    // Port 465 = TLS ab Verbindungsaufbau; sonst STARTTLS. In Produktion wird STARTTLS erzwungen,
    // ausser beim lokalen Relay auf demselben Rechner.
    secure: e.SMTP_PORT === 465,
    requireTLS: e.SMTP_PORT !== 465 && e.NODE_ENV === "production" && !["localhost", "127.0.0.1", "::1"].includes(e.SMTP_HOST),
    auth: e.SMTP_USER ? { user: e.SMTP_USER, pass: e.SMTP_PASSWORD } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  cachedTransport = { key, transporter };
  return transporter;
}

function resolveSender(e: Env, settings: ShopSettings): string | { name: string; address: string } {
  const configured = e.SMTP_FROM.trim() || settings.company.email.trim();
  if (!configured) {
    throw new DomainError("email_sender_missing", "Kein Absender: SMTP_FROM bzw. company.email in den Einstellungen fehlt.");
  }
  // "Name <adresse>" wird unveraendert uebernommen; eine reine Adresse erhaelt den Shopnamen.
  return configured.includes("<") ? configured : { name: settings.shop.name, address: configured };
}

export const sendEmail: EmailModule["sendEmail"] = async (message) => {
  const parsed = parseMessage(message);
  const db = await getDb();
  const settings = await getSettings();
  const e = env();

  const logBase = {
    template: parsed.template,
    locale: parsed.locale,
    entity: parsed.entity ?? null,
    entityId: parsed.entityId ?? null,
  };

  let rendered: RenderedEmail;
  try {
    rendered = await renderParsed(parsed, settings, resolveRecipient(parsed, settings));
  } catch (err) {
    // Auch nicht renderbare Nachrichten erscheinen im Protokoll.
    await db.insert(emailLog).values({ ...logBase, to: parsed.to || "-", subject: `(${parsed.template})`, status: "failed", error: errorText(err) });
    throw err;
  }

  const [entry] = await db
    .insert(emailLog)
    .values({ ...logBase, to: rendered.to, locale: rendered.locale, subject: rendered.subject, status: "queued" })
    .returning({ id: emailLog.id });
  if (!entry) throw new DomainError("email_log_failed", "E-Mail-Protokoll konnte nicht geschrieben werden.");

  if (!e.SMTP_HOST) {
    // Ohne SMTP wird nur protokolliert. Der Text (kann Zugangslinks enthalten) erscheint nie im Produktionslog.
    await db.update(emailLog).set({ status: "logged_only" }).where(eq(emailLog.id, entry.id));
    log("info", "email_logged_only", {
      to: rendered.to,
      template: parsed.template,
      subject: rendered.subject,
      attachments: rendered.attachments.map((a) => a.filename),
      ...(e.NODE_ENV === "development" ? { text: rendered.text } : {}),
    });
    return;
  }

  try {
    const replyTo = settings.shop.supportEmail.trim();
    await getTransport(e).sendMail({
      from: resolveSender(e, settings),
      to: rendered.to,
      ...(replyTo && emailAddress.safeParse(replyTo).success ? { replyTo } : {}),
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
      attachments: rendered.attachments.map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType })),
      headers: rendered.headers,
    });
  } catch (err) {
    const text = errorText(err);
    await db.update(emailLog).set({ status: "failed", error: text }).where(eq(emailLog.id, entry.id));
    log("error", "email_send_failed", { to: rendered.to, template: parsed.template, error: text });
    if (err instanceof DomainError) throw err;
    throw new DomainError("email_send_failed", text, { template: parsed.template });
  }
  await db.update(emailLog).set({ status: "sent", sentAt: new Date(), error: null }).where(eq(emailLog.id, entry.id));
};

/* ------------------------------------------------------------------ */
/* Protokoll (Verwaltung)                                              */
/* ------------------------------------------------------------------ */

export type EmailLogEntry = typeof emailLog.$inferSelect;
export type EmailLogStatus = EmailLogEntry["status"];
export const EMAIL_LOG_STATUSES = ["queued", "sent", "failed", "logged_only"] as const satisfies readonly EmailLogStatus[];
export type EmailLogFilter = {
  status?: EmailLogStatus;
  template?: EmailTemplate;
  /** Teil der Empfaengeradresse. */
  to?: string;
  entity?: string;
  entityId?: string;
  from?: Date;
  until?: Date;
};
export type EmailLogPage = { items: EmailLogEntry[]; total: number; page: number; pageSize: number };

/** E-Mail-Protokoll fuer die Verwaltung, neueste zuerst. Prueft keine Berechtigung (Aufrufer: requireStaff). */
export async function listEmailLog(filter?: EmailLogFilter, pagination?: { page?: number; pageSize?: number }): Promise<EmailLogPage> {
  const clamp = (value: number | undefined, fallback: number, max: number) =>
    typeof value === "number" && Number.isInteger(value) ? Math.min(Math.max(value, 1), max) : fallback;
  const page = clamp(pagination?.page, 1, 100_000);
  const pageSize = clamp(pagination?.pageSize, 50, 200);
  const text = (value: string | undefined) => (typeof value === "string" && value.trim() !== "" ? value.trim().slice(0, 320) : null);
  const date = (value: Date | undefined) => (value instanceof Date && !Number.isNaN(value.getTime()) ? value : null);

  const conditions: SQL[] = [];
  if (filter?.status && (EMAIL_LOG_STATUSES as readonly string[]).includes(filter.status)) conditions.push(eq(emailLog.status, filter.status));
  if (filter?.template && TEMPLATE_NAMES.includes(filter.template)) conditions.push(eq(emailLog.template, filter.template));
  const to = text(filter?.to);
  if (to) conditions.push(ilike(emailLog.to, `%${to.replace(/[\\%_]/g, (c) => `\\${c}`)}%`));
  const entity = text(filter?.entity);
  if (entity) conditions.push(eq(emailLog.entity, entity));
  const entityId = text(filter?.entityId);
  if (entityId) conditions.push(eq(emailLog.entityId, entityId));
  const from = date(filter?.from);
  if (from) conditions.push(gte(emailLog.createdAt, from));
  const until = date(filter?.until);
  if (until) conditions.push(lte(emailLog.createdAt, until));
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const db = await getDb();
  const [totalRow] = await db.select({ n: count() }).from(emailLog).where(where);
  const items = await db
    .select()
    .from(emailLog)
    .where(where)
    .orderBy(desc(emailLog.createdAt), desc(emailLog.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { items, total: totalRow?.n ?? 0, page, pageSize };
}

const _contract: EmailModule = { sendEmail };
void _contract;
