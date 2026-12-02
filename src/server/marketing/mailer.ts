import "server-only";
import type { Locale } from "@/lib/countries";
import { env } from "@/lib/env";
import type { EmailMessage } from "@/server/contracts";
import { sendEmail } from "@/server/email";
import type { ShopSettings } from "@/server/settings";

/**
 * Versand der Marketing-E-Mails (Double-Opt-in-Bestaetigung, Warenkorb-Erinnerung) ueber das E-Mail-Modul
 * (Vorlagen marketing_confirm / marketing_abandoned_cart). Das Marketing-Modul liefert die Texte in der Sprache
 * des Empfaengers (./texts.ts) und die Links; Layout, Impressum, SMTP und Protokoll (email_log) kommen vom
 * E-Mail-Modul. Werbemails tragen die Kopfzeilen List-Unsubscribe / List-Unsubscribe-Post (RFC 2369 / RFC 8058,
 * von Gmail und Yahoo fuer Werbung verlangt). Ohne SMTP wird nur protokolliert.
 */

export type MarketingTemplate = "marketing_confirm" | "marketing_abandoned_cart";

export type MarketingMail = {
  to: string;
  locale: Locale;
  template: MarketingTemplate;
  subject: string;
  heading: string;
  paragraphs: string[];
  /** Aufzaehlung (z. B. Warenkorbpositionen). */
  list?: { title: string; items: string[] };
  button?: { label: string; url: string };
  /** Kleingedrucktes nach dem Hauptteil (z. B. Hinweis zur Einwilligung). */
  notes?: string[];
  /** Abmeldelink (sichtbar) und One-Click-Ziel (Kopfzeile); Pflicht fuer Werbemails. */
  unsubscribe?: { label: string; hint: string; url: string; oneClickUrl: string };
  entity?: string;
  entityId?: string;
};

export type MarketingSendResult = "sent" | "logged_only";

/** Nur http(s)-Adressen kommen in eine Kopfzeile. */
function safeUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/** Baut die Nachricht fuer das E-Mail-Modul (ohne Versand; fuer Tests und Vorschau). */
export function toEmailMessage(mail: MarketingMail): EmailMessage {
  const headers: EmailMessage["headers"] = {};
  const oneClick = mail.unsubscribe ? safeUrl(mail.unsubscribe.oneClickUrl) : null;
  if (oneClick) {
    headers["List-Unsubscribe"] = `<${oneClick}>`;
    headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
  }
  return {
    to: mail.to,
    template: mail.template,
    locale: mail.locale,
    data: {
      subject: mail.subject,
      heading: mail.heading,
      paragraphs: mail.paragraphs,
      ...(mail.list ? { list: mail.list } : {}),
      ...(mail.button ? { button: mail.button } : {}),
      ...(mail.notes ? { notes: mail.notes } : {}),
      ...(mail.unsubscribe ? { unsubscribe: { label: mail.unsubscribe.label, hint: mail.unsubscribe.hint, url: mail.unsubscribe.url } } : {}),
    },
    ...(mail.entity ? { entity: mail.entity } : {}),
    ...(mail.entityId ? { entityId: mail.entityId } : {}),
    headers,
  };
}

/**
 * Versendet eine Marketing-Mail sofort (E-Mail-Modul, Protokoll in email_log).
 * Wirft bei ungueltiger Adresse, fehlendem Absender oder SMTP-Fehler (Protokoll "failed").
 * `settings` bleibt fuer die bestehenden Aufrufer in der Signatur; das E-Mail-Modul liest die Einstellungen selbst.
 */
export async function sendMarketingMail(mail: MarketingMail, settings?: ShopSettings): Promise<MarketingSendResult> {
  void settings;
  await sendEmail(toEmailMessage(mail));
  // Gleiche Regel wie sendEmail: ohne SMTP_HOST wird nur protokolliert.
  return env().SMTP_HOST ? "sent" : "logged_only";
}
