"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { formText } from "@/components/admin/ops/system/form-input";
import { OPS_ROUTES } from "@/components/admin/ops/system/routes";
import { readSetupCompanyForm, setupBankSchema, setupCompanySchema, setupSupportSchema } from "@/components/admin/setup/settings-schemas";
import { env } from "@/lib/env";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { rateLimit, requirePermission } from "@/server/auth";
import { currentIpOrNull, writeAudit } from "@/server/auth/audit";
import { DomainError } from "@/server/contracts";
import { checkAppUrl } from "@/server/ops";
import { getStripeStatus } from "@/server/payments";
import { getSettings, updateSettings } from "@/server/settings";
import { maskSecrets } from "@/server/shared/sanitize";
import { isValidCodiceFiscale, isValidPartitaIva } from "@/server/tax";

type Result = ActionResult<unknown>;

function refresh(): void {
  revalidatePath(OPS_ROUTES.setup);
  revalidatePath("/admin", "layout");
}

/** Unternehmensdaten aus dem Installation Center (settings.write). Im Audit stehen nur die Namen geaenderter Felder. */
export async function saveSetupCompanyAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("settings.write");
    const data = setupCompanySchema.parse(readSetupCompanyForm(formData));
    // Pruefziffern (Partita IVA, Codice Fiscale) prueft das Steuermodul; Fehler erscheinen am Feld.
    const issues: { code: "custom"; path: string[]; message: string; input: string }[] = [];
    if (!isValidPartitaIva(data.vatNumber)) issues.push({ code: "custom", path: ["vatNumber"], message: "validation.vatNumber", input: data.vatNumber });
    if (!isValidCodiceFiscale(data.codiceFiscale)) issues.push({ code: "custom", path: ["codiceFiscale"], message: "validation.codiceFiscale", input: data.codiceFiscale });
    if (issues.length > 0) throw new ZodError(issues);
    const before = (await getSettings()).company;
    await updateSettings({
      company: {
        legalName: data.legalName,
        vatNumber: data.vatNumber,
        codiceFiscale: data.codiceFiscale,
        email: data.email,
        pec: data.pec,
        phone: data.phone,
        reaNumber: data.reaNumber,
        address: { line1: data.line1, postalCode: data.postalCode, city: data.city, province: data.province, country: "IT" },
      },
    });
    const changed = [
      ...(["legalName", "vatNumber", "codiceFiscale", "email", "pec", "phone", "reaNumber"] as const).filter((k) => before[k] !== data[k]),
      ...(["line1", "postalCode", "city", "province"] as const).filter((k) => before.address[k] !== data[k]).map((k) => `address.${k}`),
      ...(before.address.country !== "IT" ? ["address.country"] : []),
    ];
    await writeAudit({ action: "settings.company_updated", entity: "settings", entityId: "company", data: { changed, source: "setup" }, actorId: actor.id, actorEmail: actor.email, ip: await currentIpOrNull() });
    refresh();
  });
}

/** Bankverbindung (nur Anzeige auf Rechnungen). Im Audit steht nicht die IBAN, nur ob eine hinterlegt ist. */
export async function saveSetupBankAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("settings.write");
    const { iban } = setupBankSchema.parse({ iban: formText(formData, "iban") });
    await updateSettings({ company: { iban } });
    await writeAudit({ action: "settings.bank_updated", entity: "settings", entityId: "company", data: { ibanSet: iban !== "" }, actorId: actor.id, actorEmail: actor.email, ip: await currentIpOrNull() });
    refresh();
  });
}

/** Kontaktadresse fuer Kunden und Systemmeldungen. */
export async function saveSupportEmailAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("settings.write");
    const { supportEmail } = setupSupportSchema.parse({ supportEmail: formText(formData, "supportEmail") });
    await updateSettings({ shop: { supportEmail } });
    await writeAudit({ action: "settings.shop_updated", entity: "settings", entityId: "shop", data: { changed: ["supportEmail"], source: "setup" }, actorId: actor.id, actorEmail: actor.email, ip: await currentIpOrNull() });
    refresh();
  });
}

/**
 * Prueft APP_URL: Format, in Produktion https und kein localhost, und ob unter der Adresse dieser Shop antwortet
 * (GET <APP_URL>/api/health, 5 s). Die Adresse stammt aus der Konfiguration des Betreibers, nicht aus dem Formular.
 */
export async function checkDomainAction(_: Result | null, _formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("settings.write");
    await rateLimit(`setup-domain-check:${actor.id}`, 10, 600);
    const e = env();
    const check = checkAppUrl(e.APP_URL, e.NODE_ENV === "production");
    if (!check.ok) throw new DomainError(`setup_domain_${check.reason ?? "invalid"}`);
    const url = new URL("/api/health", e.APP_URL);
    let status = 0;
    try {
      const response = await fetch(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(5000), cache: "no-store", headers: { accept: "application/json" } });
      status = response.status;
      const body = (await response.json().catch(() => null)) as { status?: unknown } | null;
      if (status !== 200 || body?.status !== "ok") throw new DomainError("setup_domain_unreachable", `HTTP ${status}`);
    } catch (error) {
      if (error instanceof DomainError) throw error;
      throw new DomainError("setup_domain_unreachable", maskSecrets(error instanceof Error ? error.message : String(error)).slice(0, 200));
    }
    return { url: e.APP_URL, status };
  }, { exposeMessage: true });
}

/**
 * Stripe-Verbindungstest: liest nur das Konto (keine Zahlung, keine Aenderung, keine LIVE-Freischaltung).
 * Ohne Schluessel: stripe_not_configured. Fehler des Kontoabrufs: stripe_error mit entschaerfter Meldung.
 */
export async function testStripeAction(_: Result | null, _formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("settings.write");
    await rateLimit(`setup-stripe-test:${actor.id}`, 10, 600);
    const status = await getStripeStatus();
    if (!status.configured) throw new DomainError(status.liveKeyBlocked ? "stripe_live_not_confirmed" : "stripe_not_configured");
    if (status.accountError || !status.account) throw new DomainError("stripe_error", maskSecrets(status.accountError ?? "").slice(0, 200));
    await writeAudit({
      action: "setup.stripe_tested",
      entity: "settings",
      entityId: "stripe",
      data: { mode: status.mode, chargesEnabled: status.account.chargesEnabled, payoutsEnabled: status.account.payoutsEnabled },
      actorId: actor.id,
      actorEmail: actor.email,
      ip: await currentIpOrNull(),
    });
    return {
      mode: status.mode,
      account: status.account.id,
      charges: status.account.chargesEnabled ? "ok" : "–",
      payouts: status.account.payoutsEnabled ? "ok" : "–",
      webhook: status.webhookSecretSet ? "ok" : "–",
    };
  }, { exposeMessage: true });
}
