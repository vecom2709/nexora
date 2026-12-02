import { CircleAlert, CircleCheck, CircleDashed } from "lucide-react";
import { Panel } from "@/components/admin/commerce/list-parts";
import { TActionButton } from "@/components/admin/products/action-kit";
import { intlFormat } from "@/components/admin/products/format";
import { ApproveForm, RejectForm, RequestPublishButton } from "@/components/admin/products/product-forms";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { can } from "@/lib/permissions";
import type { Locale } from "@/lib/countries";
import type { Tone } from "@/lib/ui/status";
import type { AdminProduct } from "@/server/catalog";
import type { ApprovalState, PublishCheck, SessionUser } from "@/server/contracts";
import { mainFeature, runPublishChecks, suggestSeoTitle } from "@/server/publisher";
import { getSettings } from "@/server/settings";
import { applySeoSuggestionAction, approveProductAction, rejectProductAction, requestPublishAction } from "../intelligence-actions";

const APPROVAL_TONE: Record<ApprovalState, Tone> = { none: "neutral", pending: "warning", approved: "success", rejected: "danger" };

/** Pruefungen vor der Veroeffentlichung (ersetzt die reine Aktivierungs-Checkliste). */
export async function PublishChecksPanel({ productId }: { productId: string }) {
  const t = await getAdminTranslations("products");
  const checks: PublishCheck[] = await runPublishChecks(productId, { persistCompliance: false });
  const failed = checks.filter((c) => c.severity === "blocking" && !c.ok).length;
  const ordered = [...checks].sort((a, b) => Number(a.severity === "warning") - Number(b.severity === "warning"));
  return (
    <Panel title={t("publish.checksTitle")} description={t("publish.checksSummary", { failed })}>
      <ul className="flex flex-col gap-3">
        {ordered.map((check) => (
          <li key={check.code} className="flex items-start gap-3 text-sm">
            {check.ok ? (
              <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
            ) : check.severity === "blocking" ? (
              <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-danger" />
            ) : (
              <CircleDashed aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
            )}
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                {t.has(`publish.checks.${check.code}`) ? t(`publish.checks.${check.code}`) : check.code}
                <Badge tone={check.severity === "blocking" ? "accent" : "neutral"}>{check.severity === "blocking" ? t("publish.blocking") : t("publish.warning")}</Badge>
              </span>
              {!check.ok && check.message ? (
                <span className="break-words text-muted-foreground">
                  {["translations", "translations_optional"].includes(check.code)
                    ? t("publish.missingDetail", { detail: check.message.toUpperCase() })
                    : t("publish.detail", { detail: check.message })}
                </span>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Freigabe: anfordern, freigeben, ablehnen. */
export async function ApprovalPanel({ product, approvalState, approvedAt, user }: { product: AdminProduct; approvalState: ApprovalState; approvedAt: Date | null; user: SessionUser }) {
  const t = await getAdminTranslations("products");
  const common = await getAdminTranslations("common");
  const f = intlFormat(await getAdminLocale());
  const settings = await getSettings();
  const canWrite = can(user.role, "products.write");
  const canPublish = can(user.role, "products.publish");
  return (
    <Panel
      title={t("publish.title")}
      description={settings.control.requireApproval.newProducts ? t("publish.approvalModeOn") : t("publish.approvalModeOff")}
    >
      <div className="flex flex-col gap-4">
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t("publish.approvalLabel")}:</span>
          <Badge tone={APPROVAL_TONE[approvalState]} dot>
            {common(`status.approval.${approvalState}`)}
          </Badge>
        </p>
        {approvalState === "approved" && approvedAt ? <p className="text-sm text-muted-foreground">{t("publish.approvedBy", { date: f.dateTime(approvedAt) })}</p> : null}
        {product.status === "active" ? (
          <Alert tone="success">{t("publish.alreadyActive")}</Alert>
        ) : canWrite && approvalState !== "pending" ? (
          <div className="flex flex-col gap-2">
            <RequestPublishButton action={requestPublishAction} productId={product.id} />
            <p className="text-sm text-muted-foreground">{t("publish.requestHint")}</p>
          </div>
        ) : null}
        {approvalState === "pending" ? (
          canPublish ? (
            <div className="flex flex-col gap-4 border-t border-border pt-4">
              <ApproveForm action={approveProductAction} productId={product.id} />
              <RejectForm action={rejectProductAction} productId={product.id} />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("publish.noPermission")}</p>
          )
        ) : null}
      </div>
    </Panel>
  );
}

/** Regelbasierter SEO-Titel-Vorschlag fuer die gewaehlte Sprache. */
export async function SeoPanel({ product, lang, canWrite }: { product: AdminProduct; lang: Locale; canWrite: boolean }) {
  const t = await getAdminTranslations("products");
  const translation = product.translations.find((tr) => tr.locale === lang);
  return (
    <Panel title={t("seo.title")} description={t("seo.description")} className="max-w-4xl">
      {!translation || translation.name.trim() === "" ? (
        <p className="text-sm text-muted-foreground">{t("seo.noName")}</p>
      ) : (
        (() => {
          const suggestion = suggestSeoTitle({ brand: product.brand, name: translation.name, feature: mainFeature(product.variants.filter((v) => v.active)) });
          return (
            <div className="flex flex-col gap-3 text-sm" lang={lang}>
              <p className="text-muted-foreground">{translation.seoTitle ? t("seo.current", { title: translation.seoTitle }) : t("seo.none")}</p>
              <div className="rounded-md border border-border bg-muted/40 p-3">
                <p className="text-xs text-muted-foreground">{t("seo.suggestion", { count: suggestion.length })}</p>
                <p className="font-medium">{suggestion}</p>
              </div>
              {canWrite && suggestion !== translation.seoTitle ? (
                <TActionButton action={applySeoSuggestionAction} fields={{ productId: product.id, locale: lang }} size="sm" className="self-start" successMessage={t("seo.applied")}>
                  {t("seo.apply")}
                </TActionButton>
              ) : null}
            </div>
          );
        })()
      )}
    </Panel>
  );
}
