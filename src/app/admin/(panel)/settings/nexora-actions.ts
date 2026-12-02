"use server";

import { revalidatePath } from "next/cache";
import {
  controlSettingsSchema,
  complianceSettingsSchema,
  killSwitchSchema,
  marketingSettingsSchema,
  notificationSettingsSchema,
  pricingSettingsSchema,
  readControlForm,
  readComplianceForm,
  readKillSwitchForm,
  readMarketingForm,
  readNotificationForm,
  readPricingForm,
  readReservesForm,
  reservesSettingsSchema,
  diffSettings,
} from "@/components/admin/setup/settings-schemas";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { requirePermission, type Permission } from "@/server/auth";
import { currentIpOrNull, writeAudit } from "@/server/auth/audit";
import type { SessionUser } from "@/server/contracts";
import { getSettings, updateSettings, type ShopSettings } from "@/server/settings";

type Result = ActionResult<unknown>;

/*
 * Neue Einstellungsbereiche (NEXORA 1.0). Jede Aktion prueft ihre Berechtigung, validiert mit zod
 * (Fehlertexte = Schluessel im Namensraum "ops") und schreibt einen Audit-Eintrag mit den geaenderten Feldern.
 * Werte: Geld in Cent, Prozente in Basispunkten.
 */

async function save<K extends keyof ShopSettings>(
  actor: SessionUser,
  section: K,
  next: Partial<ShopSettings[K]>,
  action: string,
): Promise<{ changed: string[] }> {
  const before = (await getSettings())[section];
  const after = (await updateSettings({ [section]: next } as Parameters<typeof updateSettings>[0]))[section];
  const diff = diffSettings(before as Record<string, unknown>, after as Record<string, unknown>);
  await writeAudit({
    action,
    entity: "settings",
    entityId: String(section),
    data: { changed: diff.changed, before: diff.before, after: diff.after },
    actorId: actor.id,
    actorEmail: actor.email,
    ip: await currentIpOrNull(),
  });
  if (section === "control" && diff.changed.length > 0) {
    // Auch im Ereignisprotokoll des Control Centers festhalten (Modus, Not-Aus, Limits).
    const { recordControlSettingsChange } = await import("@/server/control");
    await recordControlSettingsChange(
      before as ShopSettings["control"],
      after as ShopSettings["control"],
      actor.id,
      action === "settings.killswitches_updated" ? "settings.killswitches" : "settings",
    );
  }
  revalidatePath("/admin", "layout");
  return { changed: diff.changed };
}

async function guarded(permission: Permission): Promise<SessionUser> {
  return requirePermission(permission);
}

/** Betriebsmodus, Ausgabenlimits und Freigaberegeln (control.write). */
export async function updateControlSettingsAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await guarded("control.write");
    const data = controlSettingsSchema.parse(readControlForm(formData));
    return save(actor, "control", data, "settings.control_updated");
  });
}

/** Not-Aus fuer Lieferantenbestellungen, Verkaeufe und Werbeausgaben (control.killswitch). */
export async function updateKillSwitchesAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await guarded("control.killswitch");
    const killSwitches = killSwitchSchema.parse(readKillSwitchForm(formData));
    return save(actor, "control", { killSwitches }, "settings.killswitches_updated");
  });
}

/** Gewinnvorgaben der Profit Engine (settings.write). */
export async function updatePricingSettingsAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await guarded("settings.write");
    const data = pricingSettingsSchema.parse(readPricingForm(formData));
    return save(actor, "pricing", data, "settings.pricing_updated");
  });
}

/** Ruecklagen fuer den Cashflow (settings.write). */
export async function updateReservesSettingsAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await guarded("settings.write");
    const data = reservesSettingsSchema.parse(readReservesForm(formData));
    return save(actor, "reserves", data, "settings.reserves_updated");
  });
}

/** Benachrichtigungen (settings.write). Der Telegram-Token bleibt in der Umgebung (TELEGRAM_BOT_TOKEN). */
export async function updateNotificationSettingsAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await guarded("settings.write");
    const data = notificationSettingsSchema.parse(readNotificationForm(formData));
    return save(actor, "notifications", data, "settings.notifications_updated");
  });
}

/** Warenkorbabbruch-Hinweise (settings.write); versendet wird nur an Adressen mit Einwilligung. */
export async function updateMarketingSettingsAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await guarded("settings.write");
    const data = marketingSettingsSchema.parse(readMarketingForm(formData));
    return save(actor, "marketing", data, "settings.marketing_updated");
  });
}

/** GPSR-Sperre (settings.write). Abschalten verlangt eine ausdrueckliche Bestaetigung. */
export async function updateComplianceSettingsAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await guarded("settings.write");
    const data = complianceSettingsSchema.parse(readComplianceForm(formData));
    return save(actor, "compliance", { blockWithoutGpsr: data.blockWithoutGpsr }, "settings.compliance_updated");
  });
}
