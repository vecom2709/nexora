"use server";

import { revalidatePath } from "next/cache";
import { formChecked, formText, formValues } from "@/components/admin/finance/inputs";
import {
  companySettingsFormSchema,
  legalSettingsFormSchema,
  shopSettingsFormSchema,
  taxSettingsFormSchema,
  vatRateFormSchema,
} from "@/components/admin/finance/settings-schemas";
import { env } from "@/lib/env";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { audit, rateLimit, requirePermission } from "@/server/auth";
import { DomainError } from "@/server/contracts";
import { sendEmail } from "@/server/email";
import { getSettings, updateSettings } from "@/server/settings";
import { listVatRates, seedVatRates, upsertVatRate } from "@/server/tax";

/** Einstellungen wirken auf Shop und Verwaltung (Name, Sprachen, Preise, Rechtstexte) - alles neu aufbauen. */
function revalidateEverything(): void {
  revalidatePath("/", "layout");
}

export async function updateShopSettingsAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(
    async () => {
      const actor = await requirePermission("settings.write");
      const shop = shopSettingsFormSchema.parse({
        name: formText(formData, "name"),
        defaultLocale: formText(formData, "defaultLocale"),
        locales: formValues(formData, "locales"),
        supportEmail: formText(formData, "supportEmail"),
        shipToCountries: formValues(formData, "shipToCountries"),
        unpaidOrderTimeoutMinutes: formText(formData, "unpaidOrderTimeoutMinutes"),
      });
      await updateSettings({ shop });
      await audit({
        action: "settings.shop_updated",
        entity: "settings",
        entityId: "shop",
        data: {
          name: shop.name,
          defaultLocale: shop.defaultLocale,
          locales: shop.locales,
          shipToCountries: shop.shipToCountries,
          unpaidOrderTimeoutMinutes: shop.unpaidOrderTimeoutMinutes,
        },
        actor,
      });
      revalidateEverything();
    },
    { exposeMessage: true },
  );
}

export async function updateCompanySettingsAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(
    async () => {
      const actor = await requirePermission("settings.write");
      const company = companySettingsFormSchema.parse({
        legalName: formText(formData, "legalName"),
        vatNumber: formText(formData, "vatNumber"),
        codiceFiscale: formText(formData, "codiceFiscale"),
        line1: formText(formData, "line1"),
        postalCode: formText(formData, "postalCode"),
        city: formText(formData, "city"),
        province: formText(formData, "province"),
        country: formText(formData, "country"),
        pec: formText(formData, "pec"),
        email: formText(formData, "email"),
        phone: formText(formData, "phone"),
        reaNumber: formText(formData, "reaNumber"),
        iban: formText(formData, "iban"),
      });
      const before = (await getSettings()).company;
      await updateSettings({ company });
      // Nur protokollieren, WELCHE Angaben sich geaendert haben - keine Bank- oder Steuerdaten im Protokoll.
      const changed = [
        ...(Object.keys(company) as (keyof typeof company)[]).filter((key) => key !== "address" && company[key] !== before[key]),
        ...(Object.keys(company.address) as (keyof typeof company.address)[]).filter((key) => company.address[key] !== before.address[key]).map((key) => `address.${key}`),
      ];
      await audit({ action: "settings.company_updated", entity: "settings", entityId: "company", data: { changed }, actor });
      revalidateEverything();
    },
    { exposeMessage: true },
  );
}

export async function updateTaxSettingsAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(
    async () => {
      const actor = await requirePermission("settings.write");
      const tax = taxSettingsFormSchema.parse({
        regime: formText(formData, "regime"),
        ossRegistered: formChecked(formData, "ossRegistered"),
        pricesIncludeVat: formChecked(formData, "pricesIncludeVat"),
        forfettarioRevenueLimit: formText(formData, "forfettarioRevenueLimit"),
        forfettarioCoefficient: formText(formData, "forfettarioCoefficient"),
        forfettarioSubstituteTax: formText(formData, "forfettarioSubstituteTax"),
        inpsRate: formText(formData, "inpsRate"),
        invoiceSeries: formText(formData, "invoiceSeries"),
        creditNoteSeries: formText(formData, "creditNoteSeries"),
        receiptSeries: formText(formData, "receiptSeries"),
      });
      const before = (await getSettings()).tax;
      if (tax.regime !== before.regime && !formChecked(formData, "confirmRegimeChange")) {
        throw new DomainError("regime_change_unconfirmed", "Wechsel des Steuerregimes nicht bestaetigt");
      }
      await updateSettings({ tax });
      const changed = (Object.keys(tax) as (keyof typeof tax)[]).filter((key) => tax[key] !== before[key]);
      await audit({
        action: tax.regime !== before.regime ? "settings.tax_regime_changed" : "settings.tax_updated",
        entity: "settings",
        entityId: "tax",
        data: {
          changed,
          before: Object.fromEntries(changed.map((key) => [key, before[key]])),
          after: Object.fromEntries(changed.map((key) => [key, tax[key]])),
        },
        actor,
      });
      revalidateEverything();
    },
    { exposeMessage: true },
  );
}

export async function updateLegalSettingsAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(
    async () => {
      const actor = await requirePermission("settings.write");
      const legal = legalSettingsFormSchema.parse({
        withdrawalDays: formText(formData, "withdrawalDays"),
        extraImprint: formText(formData, "extraImprint"),
      });
      await updateSettings({ legal });
      await audit({
        action: "settings.legal_updated",
        entity: "settings",
        entityId: "legal",
        data: { withdrawalDays: legal.withdrawalDays, extraImprintLength: legal.extraImprint.length },
        actor,
      });
      revalidateEverything();
    },
    { exposeMessage: true },
  );
}

/**
 * Steuersatz anlegen oder aendern. Ist die Tabelle noch leer, gilt bis dahin die eingebaute Tabelle fuer ALLE Laender;
 * mit der ersten gepflegten Zeile gilt nur noch die Datenbank. Deshalb wird in diesem Fall zuerst die eingebaute
 * Tabelle uebernommen - sonst haetten alle uebrigen Laender ploetzlich keinen Satz mehr.
 */
export async function upsertVatRateAction(_prev: ActionResult<{ seeded: boolean }> | null, formData: FormData): Promise<ActionResult<{ seeded: boolean }>> {
  return runAction(
    async () => {
      const actor = await requirePermission("settings.write");
      const input = vatRateFormSchema.parse({
        country: formText(formData, "country"),
        vatClass: formText(formData, "vatClass"),
        rate: formText(formData, "rate"),
        validFrom: formText(formData, "validFrom"),
      });
      const existing = await listVatRates();
      const seeded = existing.length === 0;
      if (seeded) await seedVatRates();
      const previous = existing.find((row) => row.country === input.country && row.vatClass === input.vatClass && row.validFrom === input.validFrom);
      const row = await upsertVatRate(input);
      await audit({
        action: previous ? "vat_rate.updated" : "vat_rate.created",
        entity: "vat_rate",
        entityId: `${row.country}:${row.vatClass}:${row.validFrom}`,
        data: { ...row, previousRateBp: previous?.rateBp ?? null, seededBuiltinTable: seeded },
        actor,
      });
      revalidateEverything();
      return { seeded };
    },
    { exposeMessage: true },
  );
}

/** Uebernimmt die eingebaute Satztabelle in die Datenbank; bereits gepflegte Zeilen bleiben unveraendert. */
export async function seedVatRatesAction(_prev: ActionResult<{ added: number }> | null, _formData: FormData): Promise<ActionResult<{ added: number }>> {
  return runAction(
    async () => {
      const actor = await requirePermission("settings.write");
      const before = (await listVatRates()).length;
      await seedVatRates();
      const added = (await listVatRates()).length - before;
      await audit({ action: "vat_rate.builtin_table_seeded", entity: "vat_rate", data: { added }, actor });
      revalidateEverything();
      return { added };
    },
    { exposeMessage: true },
  );
}

/** Testnachricht an die Adresse fuer Systemmeldungen (Support-E-Mail, sonst E-Mail des Unternehmens). */
export async function sendTestEmailAction(
  _prev: ActionResult<{ delivered: boolean; to: string }> | null,
  _formData: FormData,
): Promise<ActionResult<{ delivered: boolean; to: string }>> {
  return runAction(
    async () => {
      const actor = await requirePermission("settings.write");
      await rateLimit(`settings-test-mail:${actor.id}`, 5, 600);
      const settings = await getSettings();
      const to = (settings.shop.supportEmail || settings.company.email).trim();
      const delivered = env().SMTP_HOST.trim() !== "";
      await sendEmail({
        to,
        template: "admin_alert",
        locale: "de",
        data: {
          subject: `Testnachricht von ${settings.shop.name}`,
          message: "Diese Nachricht wurde in der Verwaltung unter Einstellungen → E-Mail ausgelöst. Wenn Sie sie lesen, funktioniert der Versand.",
        },
        entity: "settings",
        entityId: "email-test",
      });
      await audit({ action: "settings.test_email_sent", entity: "settings", entityId: "email", data: { delivered }, actor });
      return { delivered, to };
    },
    { exposeMessage: true },
  );
}
