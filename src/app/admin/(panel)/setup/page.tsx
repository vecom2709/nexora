import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { Check, CircleDashed, PlugZap } from "lucide-react";
import { sendTestEmailAction } from "@/app/admin/(panel)/settings/actions";
import { centsToInput } from "@/components/admin/ops/system/format";
import { I18nActionButton, I18nForm } from "@/components/admin/ops/system/i18n-form";
import { OPS_ROUTES } from "@/components/admin/ops/system/routes";
import { pagePermission } from "@/components/admin/ops/system/server-i18n";
import { HealthBadge, ProgressBar } from "@/components/admin/ops/system/status-parts";
import { ControlSettingsForm, NotificationSettingsForm, PricingSettingsForm } from "@/components/admin/setup/settings-forms";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Alert, buttonVariants } from "@/components/ui";
import { getAdminTranslations, type AdminTranslator } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { getSettings, type ShopSettings } from "@/server/settings";
import { getSetupOverview, SETUP_GROUPS, type SetupStepResult } from "@/server/ops";
import { checkDomainAction, saveSetupBankAction, saveSetupCompanyAction, saveSupportEmailAction, testStripeAction } from "./actions";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("setup");
  return { title: t("title") };
}

function hintKey(t: AdminTranslator, step: SetupStepResult): string {
  if (step.variant && t.has(`steps.${step.key}.variants.${step.variant}`)) return `steps.${step.key}.variants.${step.variant}`;
  return step.state === "done" ? `steps.${step.key}.done` : `steps.${step.key}.open`;
}

/** Inhalt zum Erledigen eines Schritts direkt im Installation Center (Formular oder Pruefung). */
async function StepAction({ step, settings, t }: { step: SetupStepResult; settings: ShopSettings; t: AdminTranslator }): Promise<ReactNode> {
  const c = settings.company;
  switch (step.key) {
    case "company":
      return (
        <I18nForm
          action={saveSetupCompanyAction}
          submitLabel={t("save")}
          success={t("saved")}
          fields={[
            { kind: "text", name: "legalName", label: t("fields.legalName"), defaultValue: c.legalName, required: true, maxLength: 200 },
            { kind: "text", name: "vatNumber", label: t("fields.vatNumber"), hint: t("fields.vatNumberHint"), defaultValue: c.vatNumber, required: true, maxLength: 16, half: true },
            { kind: "text", name: "codiceFiscale", label: t("fields.codiceFiscale"), hint: t("fields.codiceFiscaleHint"), defaultValue: c.codiceFiscale, required: true, maxLength: 16, half: true },
            { kind: "text", name: "line1", label: t("fields.line1"), defaultValue: c.address.line1, required: true, maxLength: 200 },
            { kind: "text", name: "postalCode", label: t("fields.postalCode"), defaultValue: c.address.postalCode, required: true, maxLength: 5, inputMode: "numeric", half: true },
            { kind: "text", name: "city", label: t("fields.city"), defaultValue: c.address.city, required: true, maxLength: 100, half: true },
            { kind: "text", name: "province", label: t("fields.province"), hint: t("fields.provinceHint"), defaultValue: c.address.province, required: true, maxLength: 2, half: true },
            { kind: "email", name: "email", label: t("fields.email"), defaultValue: c.email, required: true, maxLength: 254, half: true },
            { kind: "email", name: "pec", label: t("fields.pec"), defaultValue: c.pec, maxLength: 254, half: true },
            { kind: "tel", name: "phone", label: t("fields.phone"), defaultValue: c.phone, maxLength: 40, half: true },
            { kind: "text", name: "reaNumber", label: t("fields.reaNumber"), defaultValue: c.reaNumber, maxLength: 40, half: true },
          ]}
          note={t("fields.countryNote")}
        />
      );
    case "support_email":
      return (
        <I18nForm
          action={saveSupportEmailAction}
          submitLabel={t("save")}
          success={t("saved")}
          fields={[{ kind: "email", name: "supportEmail", label: t("fields.supportEmail"), defaultValue: settings.shop.supportEmail, required: true, maxLength: 254 }]}
        />
      );
    case "bank":
      return (
        <I18nForm
          action={saveSetupBankAction}
          submitLabel={t("save")}
          success={t("saved")}
          fields={[{ kind: "text", name: "iban", label: t("fields.iban"), hint: t("fields.ibanHint"), defaultValue: c.iban, maxLength: 42 }]}
        />
      );
    case "domain":
      return (
        <I18nActionButton action={checkDomainAction} successTemplate={t("domainOk")}>
          {t("checkDomain")}
        </I18nActionButton>
      );
    case "stripe":
      return (
        <I18nActionButton action={testStripeAction} successTemplate={t("stripeOk")}>
          {t("testStripe")}
        </I18nActionButton>
      );
    case "email":
      return (
        <I18nActionButton action={sendTestEmailAction} successTemplate={t("emailOk")}>
          {t("testEmail")}
        </I18nActionButton>
      );
    case "profit":
      return <PricingSettingsForm values={settings.pricing} />;
    case "automation":
      return <ControlSettingsForm values={settings.control} />;
    case "notifications":
      return <NotificationSettingsForm values={settings.notifications} />;
    default:
      return null;
  }
}

const INLINE = new Set(["company", "support_email", "bank", "profit", "automation", "notifications"]);
const BUTTON = new Set(["domain", "stripe", "email"]);

export default async function SetupPage() {
  await pagePermission("settings.write");
  const [t, common, overview, settings] = await Promise.all([getAdminTranslations("setup"), getAdminTranslations("common"), getSetupOverview(), getSettings()]);
  const { facts } = overview;

  const stateLabel = (step: SetupStepResult) =>
    step.state === "done" ? t("state.done") : step.state === "not_connected" ? common("status.notConnected") : step.required ? t("state.required") : t("state.recommended");
  const health = (step: SetupStepResult) => (step.state === "done" ? "ok" : step.required ? "danger" : "warning") as "ok" | "danger" | "warning";
  const missingFields = overview.missingCompanyFields.map((f) => t(`fields.${f}`)).join(", ");

  return (
    <AdminIntlProvider namespaces={["ops"]}>
      <AdminPageHeader title={t("title")} description={t("description")} />

      <section aria-labelledby="setup-progress" className="mb-6 rounded-xl border border-border bg-surface p-5 shadow-xs">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <h2 id="setup-progress" className="text-base font-semibold text-foreground">
            {t("progress", { done: overview.done, total: overview.total })}
          </h2>
          <span className="text-2xl font-semibold tabular-nums">{overview.percent} %</span>
        </div>
        <ProgressBar percent={overview.percent} label={t("progressLabel", { percent: overview.percent })} />
        {overview.ready ? (
          <Alert tone="success" className="mt-4" title={t("readyTitle")}>
            {t("readyText")}
          </Alert>
        ) : (
          <div className="mt-4">
            <p className="text-sm font-medium text-foreground">{t("missingTitle", { count: overview.missingRequired.length })}</p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {overview.missingRequired.map((key) => (
                <li key={key}>
                  <a href={`#step-${key}`} className="inline-flex rounded-full border border-danger/40 bg-danger-soft px-3 py-1 text-sm text-danger hover:underline">
                    {t(`steps.${key}.title`)}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="mt-4 text-sm text-muted-foreground">{t("noPurchases")}</p>
      </section>

      {SETUP_GROUPS.map((group) => {
        const steps = overview.steps.filter((s) => s.group === group);
        return (
          <section key={group} aria-labelledby={`group-${group}`} className="mb-6">
            <h2 id={`group-${group}`} className="mb-3 text-lg font-semibold text-foreground">
              {t(`groups.${group}`)}
            </h2>
            <ol className="flex flex-col gap-3">
              {steps.map((step) => {
                const href = step.href && !step.href.startsWith(OPS_ROUTES.setup) ? step.href : null;
                return (
                  <li key={step.key} id={`step-${step.key}`} className="scroll-mt-24 rounded-xl border border-border bg-surface p-4 shadow-xs sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex min-w-0 gap-3">
                        <span aria-hidden="true" className="mt-0.5 shrink-0 text-muted-foreground">
                          {step.state === "done" ? <Check className="size-5 text-success" /> : step.state === "not_connected" ? <PlugZap className="size-5" /> : <CircleDashed className="size-5" />}
                        </span>
                        <div className="min-w-0">
                          <h3 className="font-medium text-foreground">{t(`steps.${step.key}.title`)}</h3>
                          <p className="mt-1 text-sm text-muted-foreground">
                            {t(hintKey(t, step), {
                              ...step.detail,
                              fields: missingFields,
                              url: facts.appUrl,
                              regime: t(`regime.${facts.taxRegime}`),
                              mode: common(`status.controlMode.${facts.controlMode}`),
                            })}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <HealthBadge health={health(step)}>{stateLabel(step)}</HealthBadge>
                        {href ? (
                          <Link href={href} className={buttonVariants({ variant: "outline", size: "sm" })}>
                            {t("open")}
                          </Link>
                        ) : null}
                      </div>
                    </div>
                    {INLINE.has(step.key) ? (
                      <details className="mt-4" open={step.key === "company" && step.state !== "done"}>
                        <summary className="cursor-pointer text-sm font-medium underline underline-offset-4">{step.state === "done" ? t("edit") : t("setUpNow")}</summary>
                        <div className="mt-4 border-t border-border pt-4">
                          <StepAction step={step} settings={settings} t={t} />
                        </div>
                      </details>
                    ) : BUTTON.has(step.key) ? (
                      <div className="mt-4">
                        <StepAction step={step} settings={settings} t={t} />
                      </div>
                    ) : null}
                    {step.key === "limits" && settings.control.mode !== "manual" ? (
                      <p className="mt-3 text-sm text-muted-foreground">
                        {t("limitsNow", {
                          daily: centsToInput(settings.control.limits.dailySpendCents),
                          monthly: centsToInput(settings.control.limits.monthlySpendCents),
                          po: centsToInput(settings.control.limits.maxPurchaseOrderCents),
                        })}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}

      <section className="rounded-xl border border-border bg-surface p-5 shadow-xs">
        <h2 className="text-base font-semibold text-foreground">{t("envTitle")}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{t("envText")}</p>
        <pre className="mt-3 overflow-x-auto rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs">
          {"STRIPE_SECRET_KEY=sk_test_…\nSTRIPE_WEBHOOK_SECRET=whsec_…\nSMTP_HOST=…\nSMTP_FROM=…\nAPP_URL=https://…\nCRON_SECRET=…\nTELEGRAM_BOT_TOKEN=…"}
        </pre>
      </section>
    </AdminIntlProvider>
  );
}
