import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import { LinkTabs, Panel } from "@/components/admin/commerce/list-parts";
import { hrefWithParams } from "@/components/admin/commerce/lib/forms";
import { TActionButton } from "@/components/admin/products/action-kit";
import { intlFormat } from "@/components/admin/products/format";
import { GpsrForm, ImageRightsForm, SafetyTextForm } from "@/components/admin/products/product-forms";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { isLocale, type Locale } from "@/lib/countries";
import type { Tone } from "@/lib/ui/status";
import type { AdminProduct } from "@/server/catalog";
import { getComplianceView } from "@/server/compliance";
import { getSettings } from "@/server/settings";
import { recheckComplianceAction, saveGpsrAction, saveImageRightsAction, saveSafetyTextAction } from "../intelligence-actions";

const STATUS_TONE: Record<string, Tone> = { ok: "success", missing: "warning", blocked: "danger" };

export async function ComplianceTab({ product, basePath, langParam }: { product: AdminProduct; basePath: string; langParam: string }) {
  const t = await getAdminTranslations("products");
  const common = await getAdminTranslations("common");
  const f = intlFormat(await getAdminLocale());
  const settings = await getSettings();
  const view = await getComplianceView(product.id);
  const defaultLocale = settings.shop.defaultLocale;
  const lang: Locale = isLocale(langParam) && settings.shop.locales.includes(langParam) ? langParam : defaultLocale;
  const texts = view.safetyTexts.find((s) => s.locale === lang);
  const hasTranslation = product.translations.some((tr) => tr.locale === lang);
  const blocking = view.issues.filter((i) => i.severity === "blocking");
  const warnings = view.issues.filter((i) => i.severity === "warning");
  const issueText = (code: string, message?: string | null) =>
    t.has(`compliance.issues.${code}`) ? t(`compliance.issues.${code}`, { detail: message ?? "" }) : code;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
        <Panel title={t("compliance.title")} description={t("compliance.description")}>
          <GpsrForm
            action={saveGpsrAction}
            productId={product.id}
            values={{
              manufacturerName: view.gpsr.manufacturerName ?? "",
              manufacturerAddress: view.gpsr.manufacturerAddress ?? "",
              manufacturerEmail: view.gpsr.manufacturerEmail ?? "",
              euResponsibleName: view.gpsr.euResponsibleName ?? "",
              euResponsibleAddress: view.gpsr.euResponsibleAddress ?? "",
              euResponsibleEmail: view.gpsr.euResponsibleEmail ?? "",
              ceMarking: view.gpsr.ceMarking === null ? "" : view.gpsr.ceMarking ? "yes" : "no",
              safetyDocUrl: view.gpsr.safetyDocUrl ?? "",
            }}
          />
        </Panel>

        <Panel title={t("compliance.safety.title")} description={t("compliance.safety.description")}>
          <LinkTabs
            label={t("compliance.safety.title")}
            active={lang}
            tabs={settings.shop.locales.map((locale) => {
              const present = Boolean(view.safetyTexts.find((s) => s.locale === locale)?.safetyWarnings?.trim());
              return {
                key: locale,
                href: hrefWithParams(basePath, { tab: "compliance", lang: locale }),
                label: f.language(locale),
                badge: present ? (
                  <>
                    <CircleCheck aria-hidden="true" className="size-4 text-success" />
                    <span className="sr-only">{t("compliance.safety.present")}</span>
                  </>
                ) : (
                  <Badge tone={locale === defaultLocale ? "danger" : "warning"}>{t("compliance.safety.missing")}</Badge>
                ),
              };
            })}
          />
          {hasTranslation ? (
            <SafetyTextForm
              key={lang}
              action={saveSafetyTextAction}
              productId={product.id}
              locale={lang}
              localeLabel={f.language(lang)}
              values={{ safetyWarnings: texts?.safetyWarnings ?? "", careInstructions: texts?.careInstructions ?? "" }}
            />
          ) : (
            <Alert tone="info">{t("compliance.safety.noTranslation")}</Alert>
          )}
        </Panel>
      </div>

      <div className="flex min-w-0 flex-col gap-6">
        <Panel
          title={t("compliance.statusLabel")}
          description={view.checkedAt ? t("compliance.checkedAt", { date: f.dateTime(view.checkedAt) }) : t("compliance.neverChecked")}
          actions={
            <TActionButton action={recheckComplianceAction} fields={{ productId: product.id }} size="sm" successMessage={t("compliance.rechecked")}>
              {t("compliance.recheck")}
            </TActionButton>
          }
        >
          <div className="flex flex-col gap-4">
            <Badge tone={STATUS_TONE[view.status] ?? "neutral"} dot className="self-start">
              {common(`status.compliance.${view.status}`)}
            </Badge>
            <div>
              <h3 className="mb-2 text-sm font-semibold">{t("compliance.issuesTitle")}</h3>
              {view.issues.length === 0 ? (
                <p className="text-sm text-muted-foreground">{view.checkedAt ? t("compliance.noIssues") : t("compliance.neverChecked")}</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {[...blocking, ...warnings].map((issue, index) => (
                    <li key={`${issue.code}-${issue.field ?? ""}-${index}`} className="flex items-start gap-2 text-sm">
                      {issue.severity === "blocking" ? (
                        <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-danger" />
                      ) : (
                        <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
                      )}
                      <span>
                        <span className="sr-only">{issue.severity === "blocking" ? t("compliance.blocking") : t("compliance.warning")}: </span>
                        {issueText(issue.code, issue.message)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </Panel>

        <Panel title={t("compliance.imageRights.title")} description={t("compliance.imageRights.description")}>
          <ImageRightsForm action={saveImageRightsAction} productId={product.id} value={view.imageRights} />
        </Panel>
      </div>
    </div>
  );
}
