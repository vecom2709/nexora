import type { Metadata } from "next";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { Panel } from "@/components/admin/commerce/list-parts";
import { ControlActionButton } from "@/components/admin/control/action-button";
import { dateOnly, dateTime, integer, money, type AdminLang } from "@/components/admin/dashboard/format";
import { Metric, linkClass } from "@/components/admin/dashboard/parts";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Alert, Badge, DataList, LineChart, Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from "@/components/ui";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { requirePermissionOrRedirect } from "@/server/auth";
import { getStripeStatus, type StripeStatus } from "@/server/payments";
import { getStripeAccountOverview } from "@/server/stripe-account";
import { syncStripeAction } from "./actions";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("stripe");
  return { title: t("title") };
}

const PAYOUT_STATUSES = ["pending", "in_transit", "paid", "failed", "canceled"];
const OPEN_DISPUTES = ["warning_needs_response", "warning_under_review", "needs_response", "under_review"];

async function loadStatus(): Promise<StripeStatus | null> {
  try {
    return await getStripeStatus();
  } catch (error) {
    unstable_rethrow(error);
    console.error("[admin] Stripe-Status nicht verfuegbar:", error);
    return null;
  }
}

export default async function StripePage() {
  await requirePermissionOrRedirect("stripe.read", { loginPath: ADMIN_ROUTES.login });
  const lang: AdminLang = await getAdminLocale();
  const t = await getAdminTranslations("stripe");
  const tc = await getAdminTranslations("common");
  const unknown = tc("status.unknown");
  const status = await loadStatus();
  const overview = await getStripeAccountOverview();
  const connected = overview.mode !== "unconfigured";
  const balance = overview.latestBalance;
  const stale = overview.balanceStale;
  const fmt = (cents: number) => money(cents, lang, unknown);

  return (
    <AdminIntlProvider namespaces={["control"]}>
      <AdminPageHeader title={t("title")} description={t("description")} />
      <div className="flex flex-col gap-6">
        {!connected ? (
          <Alert tone="warning" title={t("connection.notConnected")}>
            {status?.liveKeyBlocked ? t("connection.liveBlocked") : t("connection.notConnectedText")}
          </Alert>
        ) : overview.mode === "test" ? (
          <Alert tone="info" title={t("connection.modeTest")}>
            {t("connection.testText")}
          </Alert>
        ) : null}

        <section aria-label={t("balance.title")} className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Metric
            label={t("balance.available")}
            value={connected && balance ? fmt(balance.availableCents) : connected ? unknown : tc("status.notConnected")}
            tone={connected && balance ? "default" : "muted"}
            hint={balance ? t("balance.takenAt", { time: dateTime(balance.takenAt, lang) }) : connected ? t("balance.none") : undefined}
            badge={stale ? <Badge tone="warning">{t("balance.stale")}</Badge> : undefined}
          />
          <Metric
            label={t("balance.pending")}
            value={connected && balance ? fmt(balance.pendingCents) : connected ? unknown : tc("status.notConnected")}
            tone={connected && balance ? "default" : "muted"}
          />
          <Metric
            label={t("payouts.inTransit")}
            value={connected ? integer(overview.payoutCounts.inTransit, lang) : tc("status.notConnected")}
            hint={connected ? t("payouts.unmatchedCount", { count: overview.payoutCounts.unmatched }) : undefined}
            tone={connected ? "default" : "muted"}
          />
          <Metric
            label={t("disputes.open")}
            value={integer(overview.openDisputes.count, lang)}
            hint={overview.openDisputes.count > 0 ? fmt(overview.openDisputes.amountCents) : undefined}
            tone={overview.openDisputes.count > 0 ? "danger" : "default"}
          />
        </section>

        <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          <Panel title={t("connection.title")} className="xl:col-span-1">
            <DataList
              items={[
                {
                  label: t("connection.mode"),
                  value: (
                    <Badge tone={overview.mode === "live" ? "success" : overview.mode === "test" ? "info" : "neutral"} dot>
                      {overview.mode === "live" ? t("connection.modeLive") : overview.mode === "test" ? t("connection.modeTest") : tc("status.notConnected")}
                    </Badge>
                  ),
                },
                { label: t("connection.webhook"), value: status?.webhookSecretSet ? t("connection.webhookSet") : t("connection.webhookMissing") },
                { label: t("connection.account"), value: status?.account ? <span className="font-mono text-xs">{status.account.id}</span> : connected ? unknown : "–" },
                { label: t("connection.chargesEnabled"), value: status?.account ? (status.account.chargesEnabled ? tc("values.yes") : tc("values.no")) : unknown },
                { label: t("connection.payoutsEnabled"), value: status?.account ? (status.account.payoutsEnabled ? tc("values.yes") : tc("values.no")) : unknown },
              ]}
            />
            {status?.accountError ? <p className="mt-3 text-sm text-danger">{t("connection.accountError")}</p> : null}
            <p className="mt-4 text-sm text-muted-foreground">{t("connection.webhookEvents")}</p>
          </Panel>

          <Panel title={t("sync.title")} description={t("sync.description")} className="xl:col-span-2">
            {connected ? (
              <div className="flex flex-wrap gap-4">
                {(["balance", "payouts", "disputes"] as const).map((kind) => (
                  <ControlActionButton key={kind} action={syncStripeAction} fields={{ kind }} success={t("sync.done")}>
                    {t(`sync.${kind}`)}
                  </ControlActionButton>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t("sync.notConnected")}</p>
            )}
            <div className="mt-6">
              <LineChart
                title={t("balance.history")}
                data={overview.balanceHistory.map((h) => ({ label: dateOnly(h.day, lang).slice(0, 5), value: h.availableCents }))}
                formatValue={fmt}
                labelHeader={t("balance.day")}
                valueHeader={t("balance.available")}
                tableLabel={t("balance.table")}
                emptyLabel={t("balance.historyEmpty")}
              />
            </div>
          </Panel>
        </div>

        <Panel title={t("payouts.title")} flush>
          <Table label={t("payouts.title")}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("payouts.created")}</TableHead>
                <TableHead>{t("payouts.arrival")}</TableHead>
                <TableHead>{t("payouts.status")}</TableHead>
                <TableHead align="right">{t("payouts.amount")}</TableHead>
                <TableHead>{t("payouts.bank")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {overview.payouts.length === 0 ? (
                <TableEmpty colSpan={5}>{connected ? t("payouts.empty") : tc("status.notConnected")}</TableEmpty>
              ) : (
                overview.payouts.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="whitespace-nowrap">
                      {dateOnly(p.createdAtStripe, lang)}
                      <span className="block font-mono text-xs text-muted-foreground">{p.stripePayoutId}</span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{dateOnly(p.arrivalDate, lang)}</TableCell>
                    <TableCell>
                      <Badge tone={p.status === "paid" ? "success" : p.status === "failed" || p.status === "canceled" ? "danger" : "info"} dot>
                        {PAYOUT_STATUSES.includes(p.status) ? t(`payouts.statuses.${p.status}`) : p.status}
                      </Badge>
                    </TableCell>
                    <TableCell align="right" className="whitespace-nowrap tabular-nums">
                      {money(p.amountCents, lang, unknown)} {p.currency !== "EUR" ? p.currency : ""}
                    </TableCell>
                    <TableCell>
                      {p.bankTransactionId ? (
                        <Badge tone="success">{t("payouts.matched")}</Badge>
                      ) : p.status === "paid" ? (
                        <Link href="/admin/bank?status=unmatched" className={linkClass}>
                          {t("payouts.unmatched")}
                        </Link>
                      ) : (
                        "–"
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </Panel>

        <Panel title={t("disputes.title")} description={t("disputes.description")} flush>
          <Table label={t("disputes.title")}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("disputes.created")}</TableHead>
                <TableHead>{t("disputes.order")}</TableHead>
                <TableHead>{t("disputes.reason")}</TableHead>
                <TableHead>{t("disputes.status")}</TableHead>
                <TableHead>{t("disputes.due")}</TableHead>
                <TableHead align="right">{t("disputes.amount")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {overview.disputes.length === 0 ? (
                <TableEmpty colSpan={6}>{t("disputes.empty")}</TableEmpty>
              ) : (
                overview.disputes.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell className="whitespace-nowrap">
                      {dateOnly(d.createdAtStripe, lang)}
                      <span className="block font-mono text-xs text-muted-foreground">{d.stripeDisputeId}</span>
                    </TableCell>
                    <TableCell>
                      {d.orderId && d.orderNumber ? (
                        <Link href={`${ADMIN_ROUTES.orders}/${d.orderId}`} className={`${linkClass} font-mono`}>
                          {d.orderNumber}
                        </Link>
                      ) : (
                        unknown
                      )}
                    </TableCell>
                    <TableCell>{d.reason ?? unknown}</TableCell>
                    <TableCell>
                      <Badge tone={OPEN_DISPUTES.includes(d.status) ? "danger" : d.status === "won" ? "success" : "neutral"} dot>
                        {d.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{dateTime(d.evidenceDueBy, lang)}</TableCell>
                    <TableCell align="right" className="whitespace-nowrap tabular-nums">
                      {money(d.amountCents, lang, unknown)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </Panel>

        <Panel
          title={t("fees.title")}
          description={t("fees.description", { amount: fmt(overview.fees.monthToDateCents) })}
          flush
        >
          {overview.fees.paymentsWithoutFee > 0 ? (
            <p className="px-5 pb-3 text-sm text-warning">{t("fees.missing", { count: overview.fees.paymentsWithoutFee })}</p>
          ) : null}
          <Table label={t("fees.title")}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("fees.month")}</TableHead>
                <TableHead align="right">{t("fees.count")}</TableHead>
                <TableHead align="right">{t("fees.amount")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {overview.fees.byMonth.length === 0 ? (
                <TableEmpty colSpan={3}>{t("fees.empty")}</TableEmpty>
              ) : (
                overview.fees.byMonth.map((f) => (
                  <TableRow key={f.month}>
                    <TableCell>{f.month}</TableCell>
                    <TableCell align="right" className="tabular-nums">
                      {integer(f.payments, lang)}
                    </TableCell>
                    <TableCell align="right" className="tabular-nums">
                      {fmt(f.feeCents)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </Panel>
      </div>
    </AdminIntlProvider>
  );
}
