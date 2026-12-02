"use server";

import { z } from "zod";
import { SUPPORTED_LOCALES } from "@/lib/countries";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { getClientIp, getCurrentUser, rateLimit } from "@/server/auth";
import { currentIpOrNull, writeAudit } from "@/server/auth/audit";
import { confirmConsent, NEWSLETTER_CONSENT_VERSION, recordConsent, withdrawConsent } from "@/server/marketing";

/**
 * Oeffentliche Server Actions des Newsletters (ohne Anmeldung): Anmeldung mit Double-Opt-in, Bestaetigung,
 * Abmeldung. Schutz: Rate-Limit je IP und Adresse, Honeypot-Feld, Next-eigene Origin-Pruefung fuer Server
 * Actions. Die Antwort verraet nie, ob eine Adresse bereits angemeldet ist.
 */

const UNKNOWN_IP = "unknown";

async function limit(scope: string, perIp: number, windowSeconds: number): Promise<void> {
  const ip = await getClientIp();
  await rateLimit(`marketing:${scope}:ip:${ip}`, ip === UNKNOWN_IP ? perIp * 20 : perIp, windowSeconds);
}

const subscribeSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  consent: z.literal("on", { message: "consent_required" }),
  locale: z.enum(SUPPORTED_LOCALES),
  website: z.string().max(0).optional(),
});

/** Newsletter-Anmeldung: speichert die (unbestaetigte) Einwilligung und schickt die Bestaetigungsmail. */
export async function subscribeNewsletterAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(async () => {
    await limit("subscribe", 10, 3600);
    const data = subscribeSchema.parse({
      email: formData.get("email") ?? "",
      consent: formData.get("consent") ?? "",
      locale: formData.get("locale") ?? "",
      website: formData.get("website") ?? "",
    });
    await rateLimit(`marketing:subscribe:email:${data.email}`, 3, 24 * 3600);
    const user = await getCurrentUser().catch(() => null);
    const { consentId, confirmation } = await recordConsent({
      email: data.email,
      userId: user && user.email.toLowerCase() === data.email ? user.id : null,
      source: "newsletter_page",
      locale: data.locale,
      consentVersion: NEWSLETTER_CONSENT_VERSION,
    });
    await writeAudit({
      action: "marketing.consent.recorded",
      entity: "marketing_consent",
      entityId: consentId,
      data: { source: "newsletter_page", consentVersion: NEWSLETTER_CONSENT_VERSION, locale: data.locale, confirmation },
      actorId: user?.id ?? null,
      actorEmail: null,
      ip: await currentIpOrNull(),
    });
  });
}

const tokenSchema = z.object({ token: z.string().trim().min(16).max(300) });

/** Bestaetigt die Anmeldung (Formular statt GET-Link, damit Link-Vorschauen von Mailprogrammen nichts bestaetigen). */
export async function confirmNewsletterAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(async () => {
    await limit("confirm", 30, 3600);
    const { token } = tokenSchema.parse({ token: formData.get("token") ?? "" });
    const result = await confirmConsent(token);
    if (!result.alreadyConfirmed) {
      await writeAudit({
        action: "marketing.consent.confirmed",
        entity: "marketing_consent",
        entityId: result.consentId,
        data: { method: "double_opt_in" },
        ip: await currentIpOrNull(),
      });
    }
  });
}

/** Abmeldung per Token aus der E-Mail (Double-Opt-in- oder signiertes Abmeldetoken). */
export async function unsubscribeAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(async () => {
    await limit("unsubscribe", 30, 3600);
    const { token } = tokenSchema.parse({ token: formData.get("token") ?? "" });
    const { withdrawn } = await withdrawConsent({ token });
    await writeAudit({ action: "marketing.consent.withdrawn", entity: "marketing_consent", data: { via: "unsubscribe_page", withdrawn }, ip: await currentIpOrNull() });
  });
}
