import type { Metadata } from "next";
import Link from "next/link";
import { Plus, ReceiptText } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { EXPENSE_CATEGORY_SUGGESTIONS } from "@/components/admin/finance/expense-input";
import { countryLabel, formatDay, money, queryString } from "@/components/admin/finance/format";
import { NoAccess, pageAccess } from "@/components/admin/finance/access";
import { first, isoParam, pageParam, searchParam, type SearchParams } from "@/components/admin/finance/params";
import { Amount, FilterBar } from "@/components/admin/finance/parts";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { Stat } from "@/components/ui/data-display";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/layout";
import { Pagination } from "@/components/ui/navigation";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { pageCountOf } from "@/lib/ui/pagination";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { listExpenses } from "@/server/accounting";

export const metadata: Metadata = { title: "Ausgaben" };
export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;
const BASE = ADMIN_ROUTES.expenses;

const SAVED_NOTICES: Record<string, string> = {
  created: "Die Ausgabe wurde angelegt und im Journal gebucht.",
  updated: "Die Ausgabe wurde geändert; die Journalbuchung wurde angepasst.",
  deleted: "Die Ausgabe wurde gelöscht.",
};

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const access = await pageAccess("expenses.read");
  if (!access.ok) return <NoAccess />;
  const params = await searchParams;
  const page = pageParam(params);
  let from = isoParam(params, "from");
  let to = isoParam(params, "to");
  const invalidPeriod = from !== undefined && to !== undefined && from > to;
  if (invalidPeriod) {
    from = undefined;
    to = undefined;
  }
  const category = first(params, "category")?.slice(0, 100);
  const q = searchParam(params);
  const filterQuery = { from, to, category, q };
  const hasFilter = Object.values(filterQuery).some((value) => value !== undefined);
  const savedNotice = SAVED_NOTICES[first(params, "saved") ?? ""];

  const result = await listExpenses({ from, to, category, search: q, page, pageSize: PAGE_SIZE });
  const pageCount = pageCountOf(result.total, PAGE_SIZE);

  return (
    <>
      <AdminPageHeader
        title="Ausgaben"
        description="Betriebsausgaben außerhalb des Wareneinkaufs – etwa Werbung, Software oder Beratung. Jede Ausgabe wird im Journal gebucht und erscheint in der Gewinn- und Verlustübersicht."
        actions={
          <Link href={`${BASE}/new`} className={buttonVariants({ variant: "primary", size: "sm" })}>
            <Plus aria-hidden="true" className="size-4" />
            Ausgabe erfassen
          </Link>
        }
      />

      {savedNotice ? (
        <Alert tone="success" live className="mb-6">
          {savedNotice}
        </Alert>
      ) : null}

      <FilterBar action={BASE} label="Ausgaben filtern" resetHref={hasFilter ? BASE : undefined}>
        <Field label="Suche" hint="Lieferant, Beschreibung oder Belegnummer">
          <Input type="search" name="q" defaultValue={q ?? ""} maxLength={100} />
        </Field>
        <Field label="Kategorie" hint="Genaue Bezeichnung">
          <Input name="category" defaultValue={category ?? ""} maxLength={100} list="expense-filter-categories" autoComplete="off" />
        </Field>
        <Field label="Belegdatum von">
          <Input type="date" name="from" defaultValue={from ?? ""} />
        </Field>
        <Field label="Belegdatum bis">
          <Input type="date" name="to" defaultValue={to ?? ""} />
        </Field>
      </FilterBar>
      <datalist id="expense-filter-categories">
        {EXPENSE_CATEGORY_SUGGESTIONS.map((item) => (
          <option key={item} value={item} />
        ))}
      </datalist>

      {invalidPeriod ? (
        <Alert tone="warning" className="mb-6">
          Das Startdatum liegt nach dem Enddatum – der Zeitraum wurde nicht angewendet.
        </Alert>
      ) : null}

      {result.total === 0 ? (
        <EmptyState
          icon={<ReceiptText />}
          title={hasFilter ? "Keine Ausgaben für diese Filter" : "Noch keine Ausgaben erfasst"}
          description={
            hasFilter
              ? "Ändern Sie die Filter oder setzen Sie sie zurück."
              : "Wareneinkäufe, Versandkosten und Stripe-Gebühren bucht der Shop selbst. Alle übrigen Betriebsausgaben erfassen Sie hier."
          }
          action={
            hasFilter ? (
              <Link href={BASE} className={buttonVariants({ variant: "outline", size: "sm" })}>
                Filter zurücksetzen
              </Link>
            ) : (
              <Link href={`${BASE}/new`} className={buttonVariants({ variant: "primary", size: "sm" })}>
                Erste Ausgabe erfassen
              </Link>
            )
          }
        />
      ) : (
        <>
          <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Stat label={hasFilter ? "Ausgaben (gefiltert)" : "Ausgaben gesamt"} value={money(result.totalCents)} hint="Brutto, einschließlich IVA" />
            <Stat label="Anzahl Belege" value={String(result.total)} />
          </div>

          <p className="mb-3 text-sm text-muted-foreground" aria-live="polite">
            {result.total === 1 ? "1 Ausgabe" : `${result.total} Ausgaben`}
            {pageCount > 1 ? ` · Seite ${Math.min(page, pageCount)} von ${pageCount}` : ""}
          </p>
          <Table label="Ausgaben">
            <TableHeader>
              <TableRow>
                <TableHead>Datum</TableHead>
                <TableHead>Lieferant</TableHead>
                <TableHead>Beschreibung</TableHead>
                <TableHead>Kategorie</TableHead>
                <TableHead>Beleg</TableHead>
                <TableHead>Land</TableHead>
                <TableHead align="right">Netto</TableHead>
                <TableHead align="right">IVA</TableHead>
                <TableHead align="right">Gesamt</TableHead>
                <TableHead>
                  <span className="sr-only">Aktionen</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} className="py-10 text-center text-muted-foreground">
                    Auf dieser Seite gibt es keine Einträge mehr.
                  </TableCell>
                </TableRow>
              ) : null}
              {result.items.map((expense) => {
                const href = `${BASE}/${expense.id}${queryString({ date: expense.date })}`;
                return (
                  <TableRow key={expense.id}>
                    <TableCell className="whitespace-nowrap tabular-nums">{formatDay(expense.date)}</TableCell>
                    <TableCell className="max-w-56 font-medium">
                      <Link href={href} className="block truncate rounded-xs text-accent underline-offset-4 hover:underline">
                        {expense.vendor}
                      </Link>
                    </TableCell>
                    <TableCell className="max-w-72">
                      <span className="line-clamp-2">{expense.description}</span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{expense.category}</TableCell>
                    <TableCell className="whitespace-nowrap">{expense.documentNumber ?? "–"}</TableCell>
                    <TableCell className="whitespace-nowrap">{countryLabel(expense.vendorCountry)}</TableCell>
                    <TableCell align="right">
                      <Amount cents={expense.netCents} />
                    </TableCell>
                    <TableCell align="right">
                      <Amount cents={expense.vatCents} />
                    </TableCell>
                    <TableCell align="right">
                      <Amount cents={expense.totalCents} emphasize />
                    </TableCell>
                    <TableCell align="right">
                      <Link href={href} className={buttonVariants({ variant: "ghost", size: "sm" })} aria-label={`Ausgabe ${expense.vendor} vom ${formatDay(expense.date)} bearbeiten`}>
                        Bearbeiten
                      </Link>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <Pagination className="mt-6" page={page} pageCount={pageCount} hrefFor={(p) => `${BASE}${queryString({ ...filterQuery, page: p > 1 ? p : undefined })}`} />
        </>
      )}
    </>
  );
}
