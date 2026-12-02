import type { Metadata } from "next";
import { Panel } from "@/components/admin/commerce/list-parts";
import { KillSwitchList, LimitsForm, ModeForm } from "@/components/admin/control/control-forms";
import { centsToInput, dateTime, firstParam, money, pageParam, type AdminLang } from "@/components/admin/dashboard/format";
import { FilterLinks, Metric, paginationLabels, severityTone } from "@/components/admin/dashboard/parts";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Alert, Badge, Pagination, Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from "@/components/ui";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { can } from "@/lib/permissions";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { requirePermissionOrRedirect } from "@/server/auth";
import { actorLabels, countPendingPurchaseOrders, getAutomationStats, getControlState, getSpend, listControlEvents } from "@/server/control";
import { setKillSwitchAction, setModeAction, updateLimitsAction } from "./actions";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("control");
  return { title: t("title") };
}

const SEVERITIES = ["info", "warning", "critical"] as const;
const PAGE_SIZE = 25;

export default async function ControlCenterPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePermissionOrRedirect("control.read", { loginPath: ADMIN_ROUTES.login });
  const lang: AdminLang = await getAdminLocale();
  const t = await getAdminTranslations("control");
  const tc = await getAdminTranslations("common");
  const params = await searchParams;
  const severityParam = firstParam(params.severity);
  const severity = SEVERITIES.find((s) => s === severityParam);
  const page = pageParam(params.page);

  const state = await getControlState();
  const spend = await getSpend();
  const events = await listControlEvents({ severity, page, pageSize: PAGE_SIZE });
  const actors = await actorLabels(events.items.map((e) => e.actorId));
  const stats = await getAutomationStats();
  const pending = await countPendingPurchaseOrders();

  const canWrite = can(user.role, "control.write");
  const canKill = can(user.role, "control.killswitch");
  const pages = Math.max(1, Math.ceil(events.total / PAGE_SIZE));
  const hrefFor = (p: number, s: string | undefined = severity) => {
    const q = new URLSearchParams();
    if (s) q.set("severity", s);
    if (p > 1) q.set("page", String(p));
    const qs = q.toString();
    return `/admin/control${qs ? `?${qs}` : ""}`;
  };
  const notSet = t("limits.notSet");

  return (
    <AdminIntlProvider namespaces={["control"]}>
      <AdminPageHeader title={t("title")} description={t("description")} />
      {!canWrite ? (
        <Alert tone="info" className="mb-6">
          {t("noWritePermission")}
        </Alert>
      ) : null}

      <div className="flex flex-col gap-6">
        <section aria-label={t("stats.title")} className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          <Metric label={t("stats.autoSent")} value={stats.purchaseOrders.autoSent} />
          <Metric label={t("stats.approved")} value={stats.purchaseOrders.approved} />
          <Metric label={t("stats.blocked")} value={stats.purchaseOrders.blocked} tone={stats.purchaseOrders.blocked > 0 ? "danger" : "default"} />
          <Metric label={t("stats.manualOverride")} value={stats.purchaseOrders.manualOverride} />
          <Metric label={t("stats.pending")} value={pending} hint={t("stats.title")} />
        </section>

        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <Panel title={t("mode.title")} description={t("mode.description")}>
            <ModeForm action={setModeAction} mode={state.mode} disabled={!canWrite} />
          </Panel>
          <Panel title={t("killSwitches.title")} description={t("killSwitches.description")}>
            <KillSwitchList action={setKillSwitchAction} state={state.killSwitches} canToggle={canKill} />
            {!canKill ? <p className="mt-4 text-sm text-muted-foreground">{t("killSwitches.noPermission")}</p> : null}
          </Panel>
        </div>

        <Panel
          title={t("limits.title")}
          description={
            <>
              {t("limits.description")}{" "}
              <span className="block pt-1">
                {t("limits.spentToday", { amount: money(spend.todayCents, lang, notSet) })} ·{" "}
                {t("limits.spentMonth", { amount: money(spend.monthCents, lang, notSet) })}
              </span>
            </>
          }
        >
          <LimitsForm
            action={updateLimitsAction}
            disabled={!canWrite}
            values={{
              dailySpend: centsToInput(state.limits.dailySpendCents),
              monthlySpend: centsToInput(state.limits.monthlySpendCents),
              maxPurchaseOrder: centsToInput(state.limits.maxPurchaseOrderCents),
              minLiquidityReserve: centsToInput(state.limits.minLiquidityReserveCents),
              approvalAbove: centsToInput(state.requireApproval.purchaseOrdersAboveCents),
              newProductsRequireApproval: state.requireApproval.newProducts,
            }}
          />
        </Panel>

        <Panel
          title={t("events.title")}
          description={t("events.description")}
          flush
          actions={
            <FilterLinks
              label={t("events.filterLabel")}
              items={[
                { href: hrefFor(1, undefined), label: t("events.all"), active: !severity },
                ...SEVERITIES.map((s) => ({ href: hrefFor(1, s), label: t(`events.severity.${s}`), active: severity === s })),
              ]}
            />
          }
        >
          <Table label={t("events.title")}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("events.time")}</TableHead>
                <TableHead>{t("events.kind")}</TableHead>
                <TableHead>{t("events.message")}</TableHead>
                <TableHead>{t("events.actor")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {events.items.length === 0 ? (
                <TableEmpty colSpan={4}>{severity ? t("events.emptyFiltered") : t("events.empty")}</TableEmpty>
              ) : (
                events.items.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="whitespace-nowrap">{dateTime(e.createdAt, lang)}</TableCell>
                    <TableCell>
                      <span className="flex flex-col items-start gap-1">
                        <Badge tone={severityTone(e.severity)} dot>
                          {t(`events.severity.${e.severity}`)}
                        </Badge>
                        <span className="font-mono text-xs text-muted-foreground">{e.kind}</span>
                      </span>
                    </TableCell>
                    <TableCell className="max-w-xl">
                      <span className="break-words">{e.message}</span>
                      {Array.isArray(e.data?.reasons) && e.data.reasons.length > 0 ? (
                        <span className="mt-1 flex flex-wrap gap-1">
                          {(e.data.reasons as unknown[])
                            .filter((r): r is string => typeof r === "string")
                            .map((r) => (
                              <Badge key={r} tone="neutral">
                                {t.has(`reasons.${r}`) ? t(`reasons.${r}`) : r}
                              </Badge>
                            ))}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{e.actorId ? (actors.get(e.actorId) ?? e.actorId.slice(0, 8)) : t("events.system")}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          <div className="flex justify-center p-4">
            <Pagination page={page} pageCount={pages} hrefFor={(p) => hrefFor(p)} labels={paginationLabels(tc, pages)} />
          </div>
        </Panel>
      </div>
    </AdminIntlProvider>
  );
}
