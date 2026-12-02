"use client";

import { useActionState, useEffect, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy } from "lucide-react";
import { ActionMessage, Button, Checkbox, ConfirmButton, Field, Input, Select, Textarea } from "@/components/ui";
import { useAdminTranslations } from "@/i18n/admin-client";
import type { ActionResult } from "@/lib/ui/action";
import { cn } from "@/lib/ui/cn";
import {
  createCampaignAction,
  draftStepAction,
  generateDraftsAction,
  saveAbandonedCartSettingsAction,
  saveNotificationSettingsAction,
  sendTestNotificationAction,
  updateCampaignAction,
  updateDraftAction,
} from "@/app/admin/(panel)/marketing/actions";
import { CAMPAIGN_CHANNEL_VALUES, CAMPAIGN_STATUS_VALUES, CONTENT_PLATFORM_VALUES } from "./form-data";
import { MARKETING_ROUTES } from "./routes";

type AnyResult = ActionResult<unknown>;
type Action<T extends AnyResult> = (previous: T | null, formData: FormData) => Promise<T>;

/** Server Action an ein Formular binden; Eingaben bleiben nach einem Fehler erhalten. */
function useMarketingAction<T extends AnyResult>(action: Action<T>) {
  const [state, formAction, actionPending] = useActionState<T | null, FormData>(action, null);
  const [transitionPending, startTransition] = useTransition();
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(event.currentTarget, submitter);
    startTransition(() => formAction(data));
  };
  return { state, formAction, onSubmit, pending: actionPending || transitionPending };
}

const COMMON_ERRORS: Record<string, string> = {
  validation: "errors.validation",
  forbidden: "errors.forbidden",
  unauthenticated: "errors.unauthenticated",
  rate_limited: "errors.rateLimited",
  not_found: "errors.notFound",
};

/** Fehlercode -> Text (eigene Codes im Namensraum marketing, allgemeine in common). */
function useErrorText() {
  const t = useAdminTranslations("marketing");
  const common = useAdminTranslations("common");
  return (code: string): string => {
    if (t.has(`errors.${code}`)) return t(`errors.${code}`);
    const key = COMMON_ERRORS[code];
    return key ? common(key) : common("errors.internal");
  };
}

/** Feldfehler (Zod-Meldung als Code) -> Text. */
function useFieldError(state: AnyResult | null) {
  const t = useAdminTranslations("marketing");
  const common = useAdminTranslations("common");
  return (field: string): string | null => {
    if (!state || state.ok) return null;
    const code = state.fieldErrors?.[field]?.[0];
    if (!code) return null;
    return t.has(`fieldErrors.${code}`) ? t(`fieldErrors.${code}`) : common("form.invalid");
  };
}

function Message({ state, success }: { state: AnyResult | null; success?: ReactNode }) {
  const translate = useErrorText();
  return <ActionMessage result={state} success={success} translate={translate} />;
}

/* ------------------------------------------------------------------ */
/* Warenkorb-Erinnerungen                                              */
/* ------------------------------------------------------------------ */

export function AbandonedCartForm({ enabled, delayMinutes, canWrite }: { enabled: boolean; delayMinutes: number; canWrite: boolean }) {
  const t = useAdminTranslations("marketing");
  const common = useAdminTranslations("common");
  const { state, formAction, onSubmit, pending } = useMarketingAction(saveAbandonedCartSettingsAction);
  const fieldError = useFieldError(state);
  return (
    <form action={formAction} onSubmit={onSubmit} className="flex flex-col gap-4">
      <fieldset disabled={!canWrite} className="flex flex-col gap-4">
        <Checkbox name="enabled" defaultChecked={enabled} label={t("cart.enabledLabel")} description={t("cart.enabledHint")} />
        <Field label={t("cart.delayLabel")} hint={t("cart.delayHint")} error={fieldError("delayMinutes")}>
          <Input name="delayMinutes" type="number" min={30} max={10080} step={1} defaultValue={delayMinutes} className="max-w-40" />
        </Field>
      </fieldset>
      {canWrite ? (
        <div className="flex flex-col items-start gap-2">
          <Button type="submit" loading={pending}>
            {common("actions.save")}
          </Button>
          <Message state={state} success={common("form.saved")} />
        </div>
      ) : null}
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Kampagnen                                                           */
/* ------------------------------------------------------------------ */

export type CampaignFormDefaults = {
  id?: string;
  name: string;
  channel: string;
  status: string;
  discountCodeId: string;
  startsAt: string;
  endsAt: string;
  budget: string;
  notes: string;
};

export function CampaignForm({ defaults, discountCodes, canWrite }: { defaults: CampaignFormDefaults; discountCodes: { id: string; code: string; active: boolean }[]; canWrite: boolean }) {
  const t = useAdminTranslations("marketing");
  const common = useAdminTranslations("common");
  const router = useRouter();
  const isNew = !defaults.id;
  const { state, formAction, onSubmit, pending } = useMarketingAction(isNew ? createCampaignAction : updateCampaignAction);
  const fieldError = useFieldError(state);

  useEffect(() => {
    if (isNew && state?.ok) router.push(MARKETING_ROUTES.campaign(state.data.id));
  }, [isNew, state, router]);

  return (
    <form action={formAction} onSubmit={onSubmit} className="flex flex-col gap-5">
      {defaults.id ? <input type="hidden" name="id" value={defaults.id} /> : null}
      <fieldset disabled={!canWrite} className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <Field label={t("campaigns.fields.name")} required error={fieldError("name")} className="md:col-span-2">
          <Input name="name" defaultValue={defaults.name} maxLength={120} />
        </Field>
        <Field label={t("campaigns.fields.channel")} required error={fieldError("channel")}>
          <Select name="channel" defaultValue={defaults.channel} options={CAMPAIGN_CHANNEL_VALUES.map((value) => ({ value, label: t(`channels.${value}`) }))} />
        </Field>
        <Field label={t("campaigns.fields.status")} required error={fieldError("status")}>
          <Select name="status" defaultValue={defaults.status} options={CAMPAIGN_STATUS_VALUES.map((value) => ({ value, label: t(`campaignStatus.${value}`) }))} />
        </Field>
        <Field label={t("campaigns.fields.discountCode")} hint={t("campaigns.fields.discountCodeHint")} error={fieldError("discountCodeId")}>
          <Select
            name="discountCodeId"
            defaultValue={defaults.discountCodeId}
            placeholder={t("campaigns.fields.noDiscountCode")}
            options={discountCodes.map((d) => ({ value: d.id, label: d.active ? d.code : `${d.code} (${common("status.inactive")})` }))}
          />
        </Field>
        <Field label={t("campaigns.fields.budget")} hint={t("campaigns.fields.budgetHint")} error={fieldError("budget")}>
          <Input name="budget" inputMode="decimal" defaultValue={defaults.budget} placeholder="0,00" />
        </Field>
        <Field label={t("campaigns.fields.startsAt")} error={fieldError("startsAt")}>
          <Input name="startsAt" type="date" defaultValue={defaults.startsAt} />
        </Field>
        <Field label={t("campaigns.fields.endsAt")} error={fieldError("endsAt")}>
          <Input name="endsAt" type="date" defaultValue={defaults.endsAt} />
        </Field>
        <Field label={t("campaigns.fields.notes")} error={fieldError("notes")} className="md:col-span-2">
          <Textarea name="notes" defaultValue={defaults.notes} maxLength={2000} rows={3} />
        </Field>
      </fieldset>
      {canWrite ? (
        <div className="flex flex-col items-start gap-2">
          <Button type="submit" loading={pending}>
            {isNew ? common("actions.create") : common("actions.saveChanges")}
          </Button>
          <Message state={state} success={isNew ? undefined : common("form.saved")} />
        </div>
      ) : null}
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Textvorlagen                                                        */
/* ------------------------------------------------------------------ */

export function GenerateDraftsForm({
  locales,
  locale,
  products,
  campaigns,
}: {
  locales: { value: string; label: string }[];
  locale: string;
  products: { id: string; name: string }[];
  campaigns: { id: string; name: string }[];
}) {
  const t = useAdminTranslations("marketing");
  const router = useRouter();
  const { state, formAction, onSubmit, pending } = useMarketingAction(generateDraftsAction);
  const fieldError = useFieldError(state);
  return (
    <div className="flex flex-col gap-4">
      {/* Sprachwahl laedt die Produktliste in dieser Sprache neu. */}
      <Field label={t("content.fields.locale")}>
        <Select name="locale-switch" defaultValue={locale} options={locales} onChange={(e) => router.push(`${MARKETING_ROUTES.content}?locale=${encodeURIComponent(e.target.value)}`)} />
      </Field>
      <form action={formAction} onSubmit={onSubmit} className="flex flex-col gap-4">
        <input type="hidden" name="locale" value={locale} />
        <Field label={t("content.fields.product")} required hint={products.length === 0 ? t("content.noProducts") : undefined} error={fieldError("productId")}>
          <Select name="productId" defaultValue="" placeholder={t("content.fields.productPlaceholder")} options={products.map((p) => ({ value: p.id, label: p.name }))} />
        </Field>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium text-foreground">{t("content.fields.platforms")}</legend>
          {CONTENT_PLATFORM_VALUES.map((platform) => (
            <Checkbox key={platform} name="platforms" value={platform} defaultChecked label={t(`platforms.${platform}`)} />
          ))}
          {fieldError("platforms") ? <p className="text-sm text-danger">{fieldError("platforms")}</p> : null}
        </fieldset>
        <Field label={t("content.fields.campaign")}>
          <Select name="campaignId" defaultValue="" placeholder={t("content.fields.noCampaign")} options={campaigns.map((c) => ({ value: c.id, label: c.name }))} />
        </Field>
        <div className="flex flex-col items-start gap-2">
          <Button type="submit" loading={pending} disabled={products.length === 0}>
            {t("content.generate")}
          </Button>
          <Message state={state} success={state?.ok ? t("content.generated", { count: state.data.count }) : undefined} />
        </div>
      </form>
    </div>
  );
}

function CopyButton({ value }: { value: string }) {
  const common = useAdminTranslations("common");
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        });
      }}
    >
      {copied ? <Check aria-hidden="true" className="size-4" /> : <Copy aria-hidden="true" className="size-4" />}
      <span aria-live="polite">{copied ? common("actions.copied") : common("actions.copy")}</span>
    </Button>
  );
}

function DraftStepButton({ id, step, label, confirm, variant = "outline" }: { id: string; step: "approve" | "published" | "delete"; label: string; confirm?: { title: string; description: string }; variant?: "outline" | "primary" | "danger" }) {
  const common = useAdminTranslations("common");
  const { state, formAction, onSubmit, pending } = useMarketingAction(draftStepAction);
  return (
    <form action={formAction} onSubmit={onSubmit} className="flex flex-col items-start gap-1">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="step" value={step} />
      {confirm ? (
        <ConfirmButton
          title={confirm.title}
          description={confirm.description}
          confirmLabel={common("confirm.confirm")}
          cancelLabel={common("confirm.cancel")}
          closeLabel={common("actions.close")}
          variant={variant}
          size="sm"
          loading={pending}
        >
          {label}
        </ConfirmButton>
      ) : (
        <Button type="submit" variant={variant} size="sm" loading={pending}>
          {label}
        </Button>
      )}
      <Message state={state} />
    </form>
  );
}

export type DraftItem = { id: string; title: string | null; body: string; status: "draft" | "approved" | "published_manually"; platform: string | null };

export function DraftCard({ draft, canWrite }: { draft: DraftItem; canWrite: boolean }) {
  const t = useAdminTranslations("marketing");
  const common = useAdminTranslations("common");
  const { state, formAction, onSubmit, pending } = useMarketingAction(updateDraftAction);
  const fieldError = useFieldError(state);
  // Bearbeitung offen, bis nach dem Oeffnen ein neues erfolgreiches Ergebnis vorliegt (ohne Effekt).
  const [openedWith, setOpenedWith] = useState<AnyResult | null | undefined>(undefined);
  const editing = openedWith !== undefined && !(state?.ok && state !== openedWith);
  const setEditing = (open: boolean) => setOpenedWith(open ? state : undefined);

  return (
    <div className="flex flex-col gap-3">
      {editing ? (
        <form action={formAction} onSubmit={onSubmit} className="flex flex-col gap-3">
          <input type="hidden" name="id" value={draft.id} />
          <Field label={t("content.fields.title")} error={fieldError("title")}>
            <Input name="title" defaultValue={draft.title ?? ""} maxLength={200} />
          </Field>
          <Field label={t("content.fields.body")} required error={fieldError("body")}>
            <Textarea name="body" defaultValue={draft.body} rows={10} maxLength={5000} />
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" loading={pending}>
              {common("actions.save")}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
              {common("actions.cancel")}
            </Button>
          </div>
          <Message state={state} />
        </form>
      ) : (
        <pre className={cn("rounded-lg border border-border bg-muted/40 p-4 font-sans text-sm leading-relaxed whitespace-pre-wrap text-foreground")}>{draft.body}</pre>
      )}
      <div className="flex flex-wrap items-start gap-2">
        <CopyButton value={draft.body} />
        {canWrite && !editing && draft.status !== "published_manually" ? (
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
            {common("actions.edit")}
          </Button>
        ) : null}
        {canWrite && draft.status === "draft" ? <DraftStepButton id={draft.id} step="approve" label={common("actions.approve")} variant="primary" /> : null}
        {canWrite && draft.status === "approved" ? (
          <DraftStepButton
            id={draft.id}
            step="published"
            label={t("content.markPublished")}
            confirm={{ title: t("content.markPublishedConfirmTitle"), description: t("content.markPublishedConfirmText") }}
          />
        ) : null}
        {canWrite ? (
          <DraftStepButton id={draft.id} step="delete" label={common("actions.delete")} variant="danger" confirm={{ title: t("content.deleteConfirmTitle"), description: common("confirm.irreversible") }} />
        ) : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Benachrichtigungen                                                  */
/* ------------------------------------------------------------------ */

export function NotificationSettingsForm({ telegramEnabled, telegramChatId, emailAdmin }: { telegramEnabled: boolean; telegramChatId: string; emailAdmin: string }) {
  const t = useAdminTranslations("marketing");
  const common = useAdminTranslations("common");
  const { state, formAction, onSubmit, pending } = useMarketingAction(saveNotificationSettingsAction);
  const fieldError = useFieldError(state);
  return (
    <form action={formAction} onSubmit={onSubmit} className="flex flex-col gap-5">
      <Field label={t("notify.fields.emailAdmin")} hint={t("notify.fields.emailAdminHint")} error={fieldError("emailAdmin")}>
        <Input name="emailAdmin" type="email" autoComplete="email" defaultValue={emailAdmin} maxLength={254} />
      </Field>
      <Checkbox name="telegramEnabled" defaultChecked={telegramEnabled} label={t("notify.fields.telegramEnabled")} description={t("notify.fields.telegramEnabledHint")} />
      <Field label={t("notify.fields.telegramChatId")} hint={t("notify.fields.telegramChatIdHint")} error={fieldError("telegramChatId")}>
        <Input name="telegramChatId" defaultValue={telegramChatId} maxLength={40} autoComplete="off" spellCheck={false} className="max-w-72 font-mono" />
      </Field>
      <div className="flex flex-col items-start gap-2">
        <Button type="submit" loading={pending}>
          {common("actions.save")}
        </Button>
        <Message state={state} success={common("form.saved")} />
      </div>
    </form>
  );
}

export function TestNotificationButton({ channel, label }: { channel: "telegram" | "email"; label: string }) {
  const t = useAdminTranslations("marketing");
  const { state, formAction, onSubmit, pending } = useMarketingAction(sendTestNotificationAction);
  const result = state?.ok ? state.data : null;
  const tone = result?.status === "sent" ? "text-success" : result ? "text-danger" : "";
  return (
    <form action={formAction} onSubmit={onSubmit} className="flex flex-col items-start gap-2">
      <input type="hidden" name="channel" value={channel} />
      <Button type="submit" variant="outline" loading={pending}>
        {label}
      </Button>
      <div role="status" aria-live="polite">
        {result ? (
          <p className={cn("text-sm font-medium", tone)}>
            {t(`notify.testResult.${result.status}`)}
            {result.detail ? ` (${result.detail === "smtp_not_configured" ? t("notify.smtpNotConfigured") : result.detail})` : ""}
          </p>
        ) : null}
      </div>
      {state && !state.ok ? <Message state={state} /> : null}
    </form>
  );
}

export { CopyButton };
