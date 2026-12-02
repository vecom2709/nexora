import type { Metadata } from "next";
import { Panel } from "@/components/admin/commerce/list-parts";
import { ControlActionButton } from "@/components/admin/control/action-button";
import { BankImportForm, MatchForm } from "@/components/admin/control/bank-forms";
import { dateOnly, dateTime, firstParam, integer, money, pageParam, type AdminLang } from "@/components/admin/dashboard/format";
import { FilterLinks, Metric, paginationLabels } from "@/components/admin/dashboard/parts";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Badge, Pagination, Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from "@/components/ui";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { can } from "@/lib/permissions";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { requirePermissionOrRedirect } from "@/server/auth";
import { getLatestBankBalance, listBankImports, listBankTransactions, listUnmatchedPayouts, RECONCILE_WINDOW_BUSINESS_DAYS } from "@/server/bank";
import { matchTransactionAction, reconcileAction, unmatchTransactionAction } from "./actions";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("bank");
  return { title: t("title") };
}

const STATUSES = ["all", "unmatched", "matched"] as const;
const PAGE_SIZE = 50;

export default async function BankPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePermissionOrRedirect("finance.read", { loginPath: ADMIN_ROUTES.login });
  const lang: AdminLang = await getAdminLocale();
  const t = await getAdminTranslations("bank");
  const tc = await getAdminTranslations("common");
  const unknown = tc("status.unknown");
  const params = await searchParams;
  const statusParam = firstParam(params.status);
  const status = STATUSES.find((s) => s === statusParam) ?? "all";
  const page = pageParam(params.page);
  const canWrite = can(user.role, "finance.write");

  const balance = await getLatestBankBalance();
  const imports = await listBankImports({ pageSize: 5 });
  const transactions = await listBankTransactions({ status, page, pageSize: PAGE_SIZE });
  const unmatchedPayouts = await listUnmatchedPayouts(100);
  const unmatchedCredits = await listBankTransactions({ status: "unmatched", direction: "credit", pageSize: 1 });
  const payoutOptions = unmatchedPayouts.map((p) => ({
    id: p.id,
    label: `${dateOnly(p.arrivalDate, lang)} · ${money(p.amountCents, lang, unknown)} · ${p.stripePayoutId}`,
  }));
  const pages = Math.max(1, Math.ceil(transactions.total / PAGE_SIZE));
  const hrefFor = (p: number, s: string = status) => {
    const q = new URLSearchParams();
    if (s !== "all") q.set("status", s);
    if (p > 1) q.set("page", String(p));
    const qs = q.toString();
    return `/admin/bank${qs ? `?${qs}` : ""}`;
  };

  return (
    <AdminIntlProvider namespaces={["control", "bank"]}>
      <AdminPageHeader title={t("title")} description={t("description", { days: RECONCILE_WINDOW_BUSINESS_DAYS })} />
      <div className="flex flex-col gap-6">
        <section aria-label={t("overview")} className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Metric
            label={t("balance")}
            value={balance ? money(balance.balanceCents, lang, unknown) : unknown}
            tone={balance ? "default" : "muted"}
            hint={balance ? t("balanceAsOf", { date: dateOnly(balance.date, lang), accounts: balance.accounts.length }) : t("balanceUnknown")}
          />
          <Metric label={t("unmatchedCredits")} value={integer(unmatchedCredits.total, lang)} />
          <Metric
            label={t("unmatchedPayouts")}
            value={integer(unmatchedPayouts.length, lang)}
            tone={unmatchedPayouts.length > 0 ? "danger" : "default"}
            hint={unmatchedPayouts.length > 0 ? money(unmatchedPayouts.reduce((s, p) => s + p.amountCents, 0), lang, unknown) : undefined}
          />
        </section>

        <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          <Panel title={t("import.title")} description={t("import.description")} className="xl:col-span-2">
            {canWrite ? <BankImportForm url="/admin/bank/import" /> : <p className="text-sm text-muted-foreground">{t("noWritePermission")}</p>}
          </Panel>
          <Panel title={t("imports.title")}>
            {imports.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("imports.empty")}</p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {imports.items.map((imp) => (
                  <li key={imp.id} className="flex flex-col gap-0.5 py-2.5 first:pt-0 last:pb-0">
                    <span className="truncate font-medium text-foreground">{imp.filename}</span>
                    <span className="text-muted-foreground">
                      {dateTime(imp.createdAt, lang)} · {imp.format.toUpperCase()} · {t("imports.rows", { rows: imp.rows, duplicates: imp.duplicates })}
                    </span>
                    {imp.periodFrom ? (
                      <span className="text-muted-foreground">
                        {dateOnly(imp.periodFrom, lang)} – {dateOnly(imp.periodTo, lang)}
                        {imp.accountIban ? ` · ${imp.accountIban}` : ""}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {canWrite ? (
              <div className="mt-5 border-t border-border pt-4">
                <ControlActionButton action={reconcileAction} success={t("reconcile.done")}>
                  {t("reconcile.run")}
                </ControlActionButton>
              </div>
            ) : null}
          </Panel>
        </div>

        <Panel
          title={t("transactions.title")}
          flush
          actions={
            <FilterLinks
              label={t("transactions.filter")}
              items={STATUSES.map((s) => ({ href: hrefFor(1, s), label: t(`transactions.status.${s}`), active: status === s }))}
            />
          }
        >
          <Table label={t("transactions.title")}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("transactions.date")}</TableHead>
                <TableHead>{t("transactions.text")}</TableHead>
                <TableHead align="right">{t("transactions.amount")}</TableHead>
                <TableHead>{t("transactions.match")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {transactions.items.length === 0 ? (
                <TableEmpty colSpan={4}>{status === "all" ? t("transactions.empty") : t("transactions.emptyFiltered")}</TableEmpty>
              ) : (
                transactions.items.map((tx) => (
                  <TableRow key={tx.id}>
                    <TableCell className="whitespace-nowrap">
                      {dateOnly(tx.bookingDate, lang)}
                      {tx.valueDate && tx.valueDate !== tx.bookingDate ? <span className="block text-xs text-muted-foreground">{t("transactions.value", { date: dateOnly(tx.valueDate, lang) })}</span> : null}
                    </TableCell>
                    <TableCell className="max-w-md">
                      {tx.counterparty ? <span className="block font-medium text-foreground">{tx.counterparty}</span> : null}
                      <span className="block break-words text-muted-foreground">{tx.description ?? "–"}</span>
                      {tx.reference ? <span className="block font-mono text-xs text-muted-foreground">{tx.reference}</span> : null}
                    </TableCell>
                    <TableCell align="right" className={tx.amountCents < 0 ? "whitespace-nowrap text-danger tabular-nums" : "whitespace-nowrap text-success tabular-nums"}>
                      {money(tx.amountCents, lang, unknown)}
                      {tx.currency !== "EUR" ? ` ${tx.currency}` : ""}
                    </TableCell>
                    <TableCell>
                      {tx.matchedKind ? (
                        <div className="flex flex-col items-start gap-1.5">
                          <Badge tone="success" dot>
                            {t(`match.kinds.${tx.matchedKind}`)}
                            {tx.payoutStripeId ? ` · ${tx.payoutStripeId}` : ""}
                          </Badge>
                          <span className="text-xs text-muted-foreground">{tx.matchedBy ? t("match.manual") : t("match.automatic")}</span>
                          {canWrite ? (
                            <ControlActionButton action={unmatchTransactionAction} fields={{ id: tx.id }} variant="ghost" success={t("match.removed")}>
                              {t("match.remove")}
                            </ControlActionButton>
                          ) : null}
                        </div>
                      ) : canWrite ? (
                        <MatchForm action={matchTransactionAction} transactionId={tx.id} credit={tx.amountCents > 0} payouts={tx.amountCents > 0 ? payoutOptions : []} />
                      ) : (
                        <span className="text-sm text-muted-foreground">{t("match.open")}</span>
                      )}
                    </TableCell>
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
