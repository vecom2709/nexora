import "server-only";
import { z } from "zod";
import { env } from "@/lib/env";
import { DomainError, type ConnectionState, type NotifyChannelResult, type NotifyModule } from "@/server/contracts";
import { sendEmail } from "@/server/email";
import { enqueueJob, registerJobHandler } from "@/server/jobs";
import { getSettings, type ShopSettings } from "@/server/settings";
import { buildTelegramText, redactToken, sendTelegramMessage } from "./telegram";

/**
 * Benachrichtigungen an den Betreiber (Modul notify).
 *
 * - E-Mail: Job email.send mit Vorlage admin_alert an settings.notifications.emailAdmin
 *   (leer = shop.supportEmail bzw. company.email).
 * - Telegram (optional): Job notify.telegram ueber die Bot API mit TELEGRAM_BOT_TOKEN (Umgebung, nie geloggt)
 *   und settings.notifications.telegramChatId. Ohne Token/Chat-ID: "not_connected". Keine personenbezogenen
 *   Kundendaten in Telegram (siehe ./telegram.ts) – nur Bestellnummer, Betraege, Status.
 *
 * notifyAdmin wirft nie wegen eines nicht verbundenen oder fehlerhaften Kanals.
 */

export { buildTelegramText, sanitizeTelegramData, sendTelegramMessage, TELEGRAM_MAX_TEXT } from "./telegram";

/** Hoechstzahl der Versuche fuer einen Telegram-Job (Backoff der Warteschlange: 30 s, 1 min, 2 min, ...). */
export const TELEGRAM_JOB_MAX_ATTEMPTS = 6;

const emailSchema = z.string().trim().email().max(254);
const kindSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9][a-z0-9_.-]*$/i);

function log(level: "info" | "error", msg: string, fields: Record<string, unknown>): void {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields });
  if (level === "error") console.error(line);
  else console.info(line);
}

/** Empfaenger fuer Verwaltungsmeldungen; null = keine gueltige Adresse hinterlegt. */
export function adminEmailRecipient(settings: ShopSettings): string | null {
  for (const candidate of [settings.notifications.emailAdmin, settings.shop.supportEmail, settings.company.email]) {
    const parsed = emailSchema.safeParse(candidate);
    if (parsed.success) return parsed.data;
  }
  return null;
}

export type TelegramStatus = {
  enabled: boolean;
  tokenConfigured: boolean;
  chatIdConfigured: boolean;
  /**
   * "not_connected" = Token oder Chat-ID fehlt. "connected" heisst nur: Zugangsdaten vorhanden –
   * ob Telegram sie annimmt, zeigt erst die Testnachricht.
   */
  state: ConnectionState;
};

export type NotifyStatus = {
  telegram: TelegramStatus;
  email: { recipient: string | null; source: "emailAdmin" | "supportEmail" | "companyEmail" | null; smtpConfigured: boolean };
};

function telegramStatusOf(settings: ShopSettings): TelegramStatus {
  const tokenConfigured = env().TELEGRAM_BOT_TOKEN.trim() !== "";
  const chatIdConfigured = settings.notifications.telegramChatId.trim() !== "";
  return {
    enabled: settings.notifications.telegramEnabled,
    tokenConfigured,
    chatIdConfigured,
    state: tokenConfigured && chatIdConfigured ? "connected" : "not_connected",
  };
}

/** Stand der Kanaele fuer Verwaltung und Systemstatus (ohne externen Aufruf, ohne Geheimnisse). */
export async function getNotifyStatus(): Promise<NotifyStatus> {
  const settings = await getSettings();
  const recipient = adminEmailRecipient(settings);
  const n = settings.notifications;
  const source =
    recipient === null
      ? null
      : emailSchema.safeParse(n.emailAdmin).success
        ? "emailAdmin"
        : emailSchema.safeParse(settings.shop.supportEmail).success
          ? "supportEmail"
          : "companyEmail";
  return {
    telegram: telegramStatusOf(settings),
    email: { recipient, source, smtpConfigured: env().SMTP_HOST.trim() !== "" },
  };
}

async function queueTelegram(kind: string, data: Record<string, unknown>, settings: ShopSettings): Promise<NotifyChannelResult> {
  const status = telegramStatusOf(settings);
  if (!status.enabled) return "disabled";
  if (status.state !== "connected") return "not_connected";
  const text = buildTelegramText(kind, data, settings.shop.name);
  await enqueueJob("notify.telegram", { kind, text }, { maxAttempts: TELEGRAM_JOB_MAX_ATTEMPTS });
  return "queued";
}

async function queueEmail(kind: string, data: Record<string, unknown>, settings: ShopSettings): Promise<NotifyChannelResult> {
  const to = adminEmailRecipient(settings);
  if (!to) return "not_connected";
  await enqueueJob("email.send", {
    to,
    template: "admin_alert",
    locale: settings.shop.defaultLocale,
    data: { ...jsonSafe(data), kind },
    entity: "notify",
    entityId: kind,
  });
  return "queued";
}

/** Nur JSON-faehige Werte in die Warteschlange (Date -> ISO, Funktionen/Symbole entfallen). */
function jsonSafe(data: Record<string, unknown>): Record<string, unknown> {
  try {
    return JSON.parse(JSON.stringify(data)) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export const notifyAdmin: NotifyModule["notifyAdmin"] = async (kind, data) => {
  const parsedKind = kindSchema.safeParse(kind);
  const safeKind = parsedKind.success ? parsedKind.data : "notification";
  const payload = data && typeof data === "object" ? data : {};
  let settings: ShopSettings;
  try {
    settings = await getSettings();
  } catch (err) {
    log("error", "notify_settings_failed", { kind: safeKind, error: err instanceof Error ? err.message : String(err) });
    return { telegram: "failed", email: "failed" };
  }

  let telegram: NotifyChannelResult;
  try {
    telegram = await queueTelegram(safeKind, payload, settings);
  } catch (err) {
    telegram = "failed";
    log("error", "notify_telegram_queue_failed", { kind: safeKind, error: err instanceof Error ? err.message : String(err) });
  }
  let email: NotifyChannelResult;
  try {
    email = await queueEmail(safeKind, payload, settings);
  } catch (err) {
    email = "failed";
    log("error", "notify_email_queue_failed", { kind: safeKind, error: err instanceof Error ? err.message : String(err) });
  }
  return { telegram, email };
};

/* ------------------------------------------------------------------ */
/* Job notify.telegram                                                 */
/* ------------------------------------------------------------------ */

/** Verarbeitet einen Telegram-Job. Wirft bei Fehlern, damit die Warteschlange mit Backoff wiederholt. */
export async function handleTelegramJob(payload: { kind: string; text: string }): Promise<"sent" | "skipped"> {
  const settings = await getSettings();
  const status = telegramStatusOf(settings);
  if (!status.enabled || status.state !== "connected") {
    // Inzwischen ausgeschaltet oder Zugangsdaten entfernt: nicht senden, nicht wiederholen.
    log("info", "notify_telegram_skipped", { kind: payload.kind, enabled: status.enabled, state: status.state });
    return "skipped";
  }
  const token = env().TELEGRAM_BOT_TOKEN;
  const result = await sendTelegramMessage({ token, chatId: settings.notifications.telegramChatId, text: payload.text });
  if (result.ok) return "sent";
  const detail = redactToken(`${result.status ?? "network"}: ${result.error}`, token);
  log("error", "notify_telegram_failed", { kind: payload.kind, status: result.status, error: detail, permanent: result.permanent });
  throw new Error(`telegram_send_failed (${detail})${result.permanent ? " – Zugangsdaten bzw. Chat-ID pruefen" : ""}`);
}

registerJobHandler("notify.telegram", async (payload) => {
  await handleTelegramJob(payload);
});

/* ------------------------------------------------------------------ */
/* Testnachricht (Verwaltung)                                          */
/* ------------------------------------------------------------------ */

export type TestNotificationResult = { channel: "telegram" | "email"; status: NotifyChannelResult; detail: string | null };

/**
 * Sendet sofort (ohne Warteschlange) eine Testnachricht, damit die Verwaltung das Ergebnis direkt sieht.
 * Prueft keine Berechtigung (Aufrufer: settings.write). Wirft nur bei ungueltigem Kanal.
 */
export async function sendTestNotification(channel: "telegram" | "email"): Promise<TestNotificationResult> {
  const settings = await getSettings();
  const now = new Date().toISOString().slice(0, 16).replace("T", " ");
  if (channel === "telegram") {
    const status = telegramStatusOf(settings);
    if (status.state !== "connected") return { channel, status: "not_connected", detail: null };
    const token = env().TELEGRAM_BOT_TOKEN;
    const result = await sendTelegramMessage({
      token,
      chatId: settings.notifications.telegramChatId,
      text: buildTelegramText("test", { subject: "Testnachricht / Messaggio di prova" }, settings.shop.name),
    });
    return result.ok ? { channel, status: "sent", detail: null } : { channel, status: "failed", detail: redactToken(result.error, token) };
  }
  if (channel === "email") {
    const to = adminEmailRecipient(settings);
    if (!to) return { channel, status: "not_connected", detail: null };
    try {
      await sendEmail({
        to,
        template: "admin_alert",
        locale: settings.shop.defaultLocale,
        data: { kind: "test", subject: `Test ${now} UTC`, message: `Testnachricht / Messaggio di prova – ${settings.shop.name}` },
        entity: "notify",
        entityId: "test",
      });
      return { channel, status: env().SMTP_HOST.trim() ? "sent" : "not_connected", detail: env().SMTP_HOST.trim() ? null : "smtp_not_configured" };
    } catch (err) {
      const detail = err instanceof DomainError ? err.code : err instanceof Error ? err.message.slice(0, 300) : "unknown";
      return { channel, status: "failed", detail };
    }
  }
  throw new DomainError("invalid_input", "Unbekannter Kanal.");
}

const _contract: NotifyModule = { notifyAdmin };
void _contract;
