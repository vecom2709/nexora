"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  parseAbandonedCartForm,
  parseCampaignForm,
  parseDraftForm,
  parseGenerateForm,
  parseId,
  parseNotificationForm,
  text,
} from "@/components/admin/marketing/form-data";
import { MARKETING_ROUTES } from "@/components/admin/marketing/routes";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { requirePermission } from "@/server/auth";
import { currentIpOrNull, writeAudit } from "@/server/auth/audit";
import {
  approveContentDraft,
  createCampaign,
  deleteContentDraft,
  generateContentDrafts,
  markContentPublishedManually,
  updateCampaign,
  updateContentDraft,
} from "@/server/marketing";
import { sendTestNotification, type TestNotificationResult } from "@/server/notify";
import { updateSettings } from "@/server/settings";

/*
 * Server Actions der Marketing-Verwaltung.
 * Lesen: marketing.read (Seiten). Schreiben: marketing.write. Benachrichtigungen: settings.write.
 * Jede schreibende Aktion protokolliert im Audit-Log.
 */

type Result<T = unknown> = ActionResult<T>;

async function audit(actor: { id: string; email: string }, action: string, entity: string, entityId: string | null, data?: Record<string, unknown>) {
  await writeAudit({ action, entity, entityId, data, actorId: actor.id, actorEmail: actor.email, ip: await currentIpOrNull() });
}

/* Warenkorb-Erinnerungen ------------------------------------------- */

export async function saveAbandonedCartSettingsAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("marketing.write");
    const marketing = parseAbandonedCartForm(formData);
    await updateSettings({ marketing });
    await audit(actor, "marketing.settings.updated", "settings", "marketing", marketing);
    revalidatePath(MARKETING_ROUTES.overview);
  });
}

/* Kampagnen --------------------------------------------------------- */

export async function createCampaignAction(_: Result<{ id: string }> | null, formData: FormData): Promise<Result<{ id: string }>> {
  return runAction(async () => {
    const actor = await requirePermission("marketing.write");
    const input = parseCampaignForm(formData);
    const campaign = await createCampaign(input, actor.id);
    await audit(actor, "marketing.campaign.created", "campaign", campaign.id, { name: input.name, channel: input.channel, status: input.status, budgetCents: input.budgetCents });
    revalidatePath(MARKETING_ROUTES.campaigns);
    return { id: campaign.id };
  });
}

export async function updateCampaignAction(_: Result<{ id: string }> | null, formData: FormData): Promise<Result<{ id: string }>> {
  return runAction(async () => {
    const actor = await requirePermission("marketing.write");
    const id = parseId(formData);
    const input = parseCampaignForm(formData);
    const campaign = await updateCampaign(id, input);
    await audit(actor, "marketing.campaign.updated", "campaign", campaign.id, { name: input.name, channel: input.channel, status: input.status, budgetCents: input.budgetCents });
    revalidatePath(MARKETING_ROUTES.campaigns);
    revalidatePath(MARKETING_ROUTES.campaign(campaign.id));
    return { id: campaign.id };
  });
}

/* Textvorlagen ------------------------------------------------------ */

export async function generateDraftsAction(_: Result<{ count: number }> | null, formData: FormData): Promise<Result<{ count: number }>> {
  return runAction(async () => {
    const actor = await requirePermission("marketing.write");
    const input = parseGenerateForm(formData);
    const ids = await generateContentDrafts(input, actor.id);
    await audit(actor, "marketing.content.generated", "product", input.productId, { platforms: input.platforms, locale: input.locale, draftIds: ids });
    revalidatePath(MARKETING_ROUTES.content);
    return { count: ids.length };
  });
}

export async function updateDraftAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("marketing.write");
    const input = parseDraftForm(formData);
    await updateContentDraft(input.id, { title: input.title, body: input.body });
    await audit(actor, "marketing.content.updated", "content_draft", input.id);
    revalidatePath(MARKETING_ROUTES.content);
  });
}

const draftStepSchema = z.enum(["approve", "published", "delete"]);

/** Freigeben, "manuell veroeffentlicht" vermerken oder loeschen (Feld "step"). */
export async function draftStepAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("marketing.write");
    const id = parseId(formData);
    const step = draftStepSchema.parse(text(formData, "step"));
    if (step === "approve") await approveContentDraft(id, actor.id);
    else if (step === "published") await markContentPublishedManually(id);
    else await deleteContentDraft(id);
    await audit(actor, `marketing.content.${step === "approve" ? "approved" : step === "published" ? "published_manually" : "deleted"}`, "content_draft", id);
    revalidatePath(MARKETING_ROUTES.content);
  });
}

/* Benachrichtigungen ------------------------------------------------- */

export async function saveNotificationSettingsAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("settings.write");
    const notifications = parseNotificationForm(formData);
    await updateSettings({ notifications });
    await audit(actor, "notify.settings.updated", "settings", "notifications", {
      telegramEnabled: notifications.telegramEnabled,
      telegramChatIdSet: notifications.telegramChatId !== "",
      emailAdminSet: notifications.emailAdmin !== "",
    });
    revalidatePath(MARKETING_ROUTES.notifications);
  });
}

const channelSchema = z.enum(["telegram", "email"]);

export async function sendTestNotificationAction(_: Result<TestNotificationResult> | null, formData: FormData): Promise<Result<TestNotificationResult>> {
  return runAction(async () => {
    const actor = await requirePermission("settings.write");
    const channel = channelSchema.parse(text(formData, "channel"));
    const result = await sendTestNotification(channel);
    await audit(actor, "notify.test_sent", "notify", channel, { status: result.status });
    return result;
  });
}
