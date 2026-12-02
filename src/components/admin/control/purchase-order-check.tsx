import { Alert, Badge, DataList, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui";
import type { AdminTranslator } from "@/i18n/admin";
import type { ControlEventRow, PurchaseOrderCheck } from "@/server/control";
import { dateTime, integer, money, type AdminLang } from "../dashboard/format";
import { severityTone } from "../dashboard/parts";
import { ControlActionButton, type ControlAction } from "./action-button";

/**
 * Pruefergebnis des Control Centers auf der Detailseite einer Lieferantenbestellung, mit Freigabe-Knopf.
 * Server Component; der Knopf ist eine Client-Komponente (Provider mit Namensraum "control" noetig).
 */
export function PurchaseOrderControlSection({
  po,
  check,
  events,
  lang,
  t,
  unknown,
  canApprove,
  approveAction,
}: {
  po: { id: string; number: string; supplierName: string; status: string; channel: "api" | "email" | "manual" | null };
  check: PurchaseOrderCheck | null;
  events: ControlEventRow[];
  lang: AdminLang;
  t: AdminTranslator;
  unknown: string;
  canApprove: boolean;
  approveAction: ControlAction;
}) {
  const unsent = po.status === "pending" || po.status === "failed";
  const reasonLabel = (r: string) => (t.has(`reasons.${r}`) ? t(`reasons.${r}`) : r);
  const fmt = (cents: number | null) => money(cents, lang, unknown);
  const sourceLabel = (item: PurchaseOrderCheck["items"][number]) =>
    item.source === "adapter"
      ? t("check.sourceAdapter")
      : item.source === "feed"
        ? item.feedAgeMinutes === null
          ? t("check.sourceFeedUnknownAge")
          : t("check.sourceFeed", { minutes: item.feedAgeMinutes })
        : t("check.sourceNone");

  return (
    <section aria-labelledby="control-check-title" className="rounded-xl border border-border bg-surface shadow-xs">
      <div className="flex flex-col gap-1 border-b border-border px-5 py-4 sm:px-6">
        <h2 id="control-check-title" className="text-base font-semibold text-foreground">
          {t("check.title")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("check.description")}</p>
      </div>
      <div className="flex flex-col gap-5 p-5 sm:p-6">
        {check === null ? (
          <p className="text-sm text-muted-foreground">{t("check.unavailable")}</p>
        ) : (
          <>
            {unsent ? (
              <Alert tone={check.reasons.includes("killswitch_purchase_orders") ? "danger" : check.reasons.length === 0 ? "success" : "warning"}>
                {check.reasons.includes("killswitch_purchase_orders") ? t("check.blocked") : check.reasons.length === 0 ? t("check.allowed") : t("check.requiresApproval")}
              </Alert>
            ) : null}
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-foreground">{t("check.reasons")}</h3>
              {check.reasons.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("check.noReasons")}</p>
              ) : (
                <ul className="flex flex-wrap gap-1.5">
                  {check.reasons.map((r) => (
                    <li key={r}>
                      <Badge tone={r === "killswitch_purchase_orders" || r === "margin_negative" ? "danger" : "warning"}>{reasonLabel(r)}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <DataList
              items={[
                { label: t("check.amountStored"), value: fmt(check.amounts.storedCents) },
                { label: t("check.amountCurrent"), value: fmt(check.amounts.currentCents) },
                { label: t("check.revenueNet"), value: fmt(check.amounts.revenueNetCents) },
                {
                  label: t("check.contribution"),
                  value: (
                    <span className={check.amounts.contributionCents < 0 ? "text-danger" : undefined}>
                      {fmt(check.amounts.contributionCents)}
                      <span className="block text-xs text-muted-foreground">
                        {t("check.contributionOrder")}: {fmt(check.amounts.orderContributionCents)} · {t("check.contributionPricing")}: {fmt(check.amounts.pricingContributionCents)}
                      </span>
                    </span>
                  ),
                },
                { label: t("check.freeLiquidity"), value: fmt(check.liquidity.freeCents) },
                { label: t("check.requiredLiquidity"), value: fmt(check.liquidity.requiredCents) },
                { label: t("check.spendToday"), value: `${fmt(check.spend.todayCents)} / ${check.spend.dailyLimitCents > 0 ? fmt(check.spend.dailyLimitCents) : t("limits.notSet")}` },
                { label: t("check.spendMonth"), value: `${fmt(check.spend.monthCents)} / ${check.spend.monthlyLimitCents > 0 ? fmt(check.spend.monthlyLimitCents) : t("limits.notSet")}` },
              ]}
            />
            {check.items.length > 0 ? (
              <Table label={t("check.items")}>
                <TableHeader>
                  <TableRow>
                    <TableHead>SKU</TableHead>
                    <TableHead align="right">{t("check.stock")}</TableHead>
                    <TableHead align="right">{t("check.unitCost")}</TableHead>
                    <TableHead align="right">{t("check.currentUnitCost")}</TableHead>
                    <TableHead>{t("check.source")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {check.items.map((item) => (
                    <TableRow key={item.supplierSku}>
                      <TableCell className="font-mono text-xs">
                        {item.supplierSku} × {integer(item.quantity, lang)}
                      </TableCell>
                      <TableCell align="right" className="tabular-nums">
                        {item.stock === null ? unknown : integer(item.stock, lang)}
                      </TableCell>
                      <TableCell align="right" className="tabular-nums">
                        {fmt(item.unitCostCents)}
                      </TableCell>
                      <TableCell
                        align="right"
                        className={item.currentUnitCostCents !== null && item.currentUnitCostCents > item.unitCostCents ? "text-danger tabular-nums" : "tabular-nums"}
                      >
                        {fmt(item.currentUnitCostCents)}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">{sourceLabel(item)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : null}
            {check.notes.length > 0 ? (
              <ul className="list-disc pl-5 text-sm text-muted-foreground">
                {check.notes.map((n) => (
                  <li key={n}>{t.has(`check.notes.${n}`) ? t(`check.notes.${n}`) : n}</li>
                ))}
              </ul>
            ) : null}
            {unsent ? (
              po.channel === "manual" || po.channel === null ? (
                <p className="text-sm text-muted-foreground">{t("check.approveManualChannel")}</p>
              ) : canApprove ? (
                <ControlActionButton
                  action={approveAction}
                  fields={{ id: po.id, note: "" }}
                  variant="primary"
                  size="md"
                  disabled={check.reasons.includes("killswitch_purchase_orders")}
                  success={t("check.approved")}
                  confirm={{
                    title: t("check.approveConfirmTitle", { number: po.number }),
                    description: [
                      t("check.approveConfirmText", { amount: fmt(check.amounts.currentCents), supplier: po.supplierName }),
                      check.reasons.length > 0 ? t("check.approveConfirmReasons", { reasons: check.reasons.map(reasonLabel).join(", ") }) : "",
                    ]
                      .filter(Boolean)
                      .join(" "),
                    confirmLabel: t("check.approve"),
                    confirmVariant: "primary",
                  }}
                >
                  {t("check.approve")}
                </ControlActionButton>
              ) : (
                <p className="text-sm text-muted-foreground">{t("check.noPermission")}</p>
              )
            ) : null}
          </>
        )}
        {events.length > 0 ? (
          <div className="flex flex-col gap-2 border-t border-border pt-4">
            <h3 className="text-sm font-semibold text-foreground">{t("check.history")}</h3>
            <ul className="flex flex-col gap-2 text-sm">
              {events.map((e) => (
                <li key={e.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <Badge tone={severityTone(e.severity)} dot>
                    {t(`events.severity.${e.severity}`)}
                  </Badge>
                  <span className="text-muted-foreground">{dateTime(e.createdAt, lang)}</span>
                  <span className="break-words text-foreground">{e.message}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </section>
  );
}
