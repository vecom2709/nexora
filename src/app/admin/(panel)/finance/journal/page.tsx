import type { Metadata } from "next";
import Link from "next/link";
import { BookOpen } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { NoAccess, pageAccess } from "@/components/admin/finance/access";
import { CorrectionEntryForm, ReverseEntryForm } from "@/components/admin/finance/finance-forms";
import { FINANCE_PATHS, FinancePresets, FinanceTabs } from "@/components/admin/finance/finance-tabs";
import { lastDayOfMonth, queryString, todayIso } from "@/components/admin/finance/format";
import { dayIn, moneyIn } from "@/components/admin/finance/i18n-format";
import { enumParam, pageParam, periodParam, searchParam, type SearchParams } from "@/components/admin/finance/params";
import { Amount, DownloadLink, FilterBar, HelpDetails, Section } from "@/components/admin/finance/parts";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/layout";
import { Pagination } from "@/components/ui/navigation";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { pageCountOf } from "@/lib/ui/pagination";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import type { Tone } from "@/lib/ui/status";
import { LEDGER_TYPES, MANUAL_LEDGER_TYPES, listLedgerEntries, type LedgerListItem } from "@/server/accounting";
import { createCorrectionAction, reverseEntryAction } from "../actions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("finance");
  return { title: t("journal.metaTitle") };
}
export const dynamic = "force-dynamic";

const PAGE_SIZE = 100;
const BASE = FINANCE_PATHS.journal;

const TYPE_TONES: Record<string, Tone> = {
  sale: "success",
  refund: "warning",
  stripe_fee: "neutral",
  supplier_cost: "info",
  shipping_cost: "info",
  expense: "accent",
  tax_payment: "neutral",
  payout: "neutral",
  other: "neutral",
};

type Translator = Awaited<ReturnType<typeof getAdminTranslations>>;

/** Belegzuordnung: Verweise der Buchung auf Bestellung, Dokument, Lieferantenbestellung, Ausgabe. */
function References({ row, t, canSee }: { row: LedgerListItem; t: Translator; canSee: { invoices: boolean; expenses: boolean; orders: boolean } }) {
  const links: { href: string | null; label: string }[] = [];
  if (row.orderId) links.push({ href: canSee.orders ? `${ADMIN_ROUTES.orders}/${row.orderId}` : null, label: t("journal.refs.order") });
  if (row.invoiceId) links.push({ href: canSee.invoices ? `${ADMIN_ROUTES.invoices}/${row.invoiceId}` : null, label: t("journal.refs.invoice") });
  if (row.purchaseOrderId) links.push({ href: canSee.orders ? `${ADMIN_ROUTES.purchaseOrders}/${row.purchaseOrderId}` : null, label: t("journal.refs.purchaseOrder") });
  if (row.expenseId) links.push({ href: canSee.expenses ? `${ADMIN_ROUTES.expenses}/${row.expenseId}` : null, label: t("journal.refs.expense") });
  if (row.paymentId) links.push({ href: null, label: t("journal.refs.payment") });
  if (row.refundId) links.push({ href: null, label: t("journal.refs.refund") });
  if (links.length === 0) return <span className="text-muted-foreground">{t("journal.refs.none")}</span>;
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1">
      {links.map((link) =>
        link.href ? (
          <Link key={link.label} href={link.href} className="rounded-xs text-accent underline-offset-4 hover:underline">
            {link.label}
          </Link>
        ) : (
          <span key={link.label} className="text-muted-foreground">
            {link.label}
          </span>
        ),
      )}
    </span>
  );
}

export default async function JournalPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const access = await pageAccess("finance.read");
  if (!access.ok) return <NoAccess />;
  const [t, lang] = await Promise.all([getAdminTranslations("finance"), getAdminLocale()]);
  const params = await searchParams;
  const today = todayIso();
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const period = periodParam(params, { from: `${today.slice(0, 8)}01`, to: lastDayOfMonth(year, month) });
  const type = enumParam(params, "type", LEDGER_TYPES);
  const search = searchParam(params);
  const page = pageParam(params);
  const canWrite = access.can("finance.write");
  const canSee = { invoices: access.can("invoices.read"), expenses: access.can("expenses.read"), orders: access.can("orders.read") };

  const list = await listLedgerEntries({ from: period.from, to: period.to, types: type ? [type] : undefined, search, page, pageSize: PAGE_SIZE });
  const pageCount = pageCountOf(list.total, PAGE_SIZE);
  const filterQuery = { from: period.from, to: period.to, type, q: search };

  return (
    <AdminIntlProvider namespaces={["finance"]}>
      <AdminPageHeader
        title={t("journal.title")}
        description={t("journal.description")}
        actions={access.can("finance.export") ? <DownloadLink href={`${FINANCE_PATHS.journalCsv}${queryString({ from: period.from, to: period.to, type })}`}>{t("journal.csv")}</DownloadLink> : undefined}
      />
      <FinanceTabs active="journal" can={access.can} />

      <Alert tone="info" className="mb-6">
        {t("journal.immutable")}
      </Alert>

      <FinancePresets base={BASE} today={today} active={period} extra={{ type, q: search }} />
      <FilterBar action={BASE} label={t("filter.label")} submitLabel={t("filter.apply")} resetLabel={t("filter.reset")} resetHref={BASE}>
        <Field label={t("filter.from")}>
          <Input type="date" name="from" defaultValue={period.from} />
        </Field>
        <Field label={t("filter.to")}>
          <Input type="date" name="to" defaultValue={period.to} />
        </Field>
        <Field label={t("filter.type")}>
          <Select name="type" defaultValue={type ?? ""} placeholder={t("filter.allTypes")} options={LEDGER_TYPES.map((v) => ({ value: v, label: t(`ledgerTypes.${v}`) }))} />
        </Field>
        <Field label={t("filter.search")}>
          <Input type="search" name="q" defaultValue={search ?? ""} maxLength={100} />
        </Field>
      </FilterBar>
      {period.invalid ? (
        <Alert tone="warning" className="mb-6">
          {t("filter.invalidPeriod")}
        </Alert>
      ) : null}
      {!canWrite ? <p className="mb-4 text-sm text-muted-foreground">{t("readOnly")}</p> : null}

      <div className="flex flex-col gap-8">
        {list.total === 0 ? (
          <EmptyState icon={<BookOpen />} title={t("journal.empty")} />
        ) : (
          <Section title={t("journal.count", { count: list.total })}>
            <div className="overflow-x-auto">
              <Table label={t("journal.title")}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("journal.columns.date")}</TableHead>
                    <TableHead>{t("journal.columns.type")}</TableHead>
                    <TableHead>{t("journal.columns.description")}</TableHead>
                    <TableHead align="right">{t("journal.columns.amount")}</TableHead>
                    <TableHead align="right">{t("journal.columns.vat")}</TableHead>
                    <TableHead>{t("journal.columns.references")}</TableHead>
                    <TableHead>{t("journal.columns.status")}</TableHead>
                    {canWrite ? <TableHead>{t("journal.columns.actions")}</TableHead> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {list.items.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="whitespace-nowrap tabular-nums">{dayIn(row.date, lang)}</TableCell>
                      <TableCell>
                        <Badge tone={TYPE_TONES[row.type] ?? "neutral"}>{t(`ledgerTypes.${row.type}`)}</Badge>
                      </TableCell>
                      <TableCell className="max-w-md break-words">{row.description}</TableCell>
                      <TableCell align="right">
                        <Amount cents={row.amountCents} />
                      </TableCell>
                      <TableCell align="right">
                        <Amount cents={row.vatCents} />
                      </TableCell>
                      <TableCell>
                        <References row={row} t={t} canSee={canSee} />
                      </TableCell>
                      <TableCell>
                        <span className="flex flex-wrap gap-1">
                          {row.reversedById ? <Badge tone="warning">{t("journal.badges.reversed")}</Badge> : null}
                          {row.reversesId ? <Badge tone="neutral">{t("journal.badges.reversal")}</Badge> : null}
                          {row.manual ? <Badge tone="info">{t("journal.badges.manual")}</Badge> : null}
                        </span>
                      </TableCell>
                      {canWrite ? (
                        <TableCell>{row.reversedById || row.reversesId ? null : <ReverseEntryForm action={reverseEntryAction} entryId={row.id} />}</TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableHead scope="row" colSpan={3}>
                      {t("journal.sum")}
                    </TableHead>
                    <TableCell align="right">
                      <Amount cents={list.sumCents} emphasize />
                    </TableCell>
                    <TableCell align="right">
                      <Amount cents={list.sumVatCents} emphasize />
                    </TableCell>
                    <TableCell colSpan={canWrite ? 3 : 2} />
                  </TableRow>
                </TableFooter>
              </Table>
            </div>
            {pageCount > 1 ? (
              <Pagination page={Math.min(page, pageCount)} pageCount={pageCount} hrefFor={(p) => `${BASE}${queryString({ ...filterQuery, page: p })}`} />
            ) : null}
          </Section>
        )}

        <Section title={t("journal.byType")}>
          <Table label={t("journal.byType")}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("journal.columns.type")}</TableHead>
                <TableHead align="right">#</TableHead>
                <TableHead align="right">{t("journal.columns.amount")}</TableHead>
                <TableHead align="right">{t("journal.columns.vat")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.byType
                .filter((row) => row.count > 0)
                .map((row) => (
                  <TableRow key={row.type}>
                    <TableCell>{t(`ledgerTypes.${row.type}`)}</TableCell>
                    <TableCell align="right" className="tabular-nums">
                      {row.count}
                    </TableCell>
                    <TableCell align="right">{moneyIn(row.amountCents, lang)}</TableCell>
                    <TableCell align="right">{moneyIn(row.vatCents, lang)}</TableCell>
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        </Section>

        {canWrite ? (
          <Section title={t("journal.correction.title")} description={t("journal.correction.description")}>
            <HelpDetails summary={t("journal.correction.title")}>
              <CorrectionEntryForm action={createCorrectionAction} today={today} types={MANUAL_LEDGER_TYPES.map((v) => ({ value: v, label: t(`ledgerTypes.${v}`) }))} />
            </HelpDetails>
          </Section>
        ) : null}
      </div>
    </AdminIntlProvider>
  );
}
