import type { Metadata } from "next";
import Link from "next/link";
import { ShoppingBag } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { FilterForm, ListFooter } from "@/components/admin/commerce/list-parts";
import { addDays, formatDateTime, startOfBusinessDay } from "@/components/admin/commerce/lib/dates";
import { firstParam, parseDateParam, parsePage } from "@/components/admin/commerce/lib/forms";
import { requirePermissionPage } from "@/components/admin/commerce/lib/guard";
import { countryLabel, CUSTOMER_TYPE_LABELS } from "@/components/admin/commerce/lib/labels";
import { StatusBadge } from "@/components/ui/badge";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/layout";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatMoney } from "@/lib/money";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { STATUS_META } from "@/lib/ui/status";
import { adminListOrders, ORDER_STATUSES, type OrderStatus } from "@/server/orders";

export const metadata: Metadata = { title: "Bestellungen" };

const PAGE_SIZE = 25;
const money = (cents: number) => formatMoney(cents, "de");

export default async function AdminOrdersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermissionPage("orders.read");
  const params = await searchParams;
  const statusParam = firstParam(params.status);
  const status = (ORDER_STATUSES as readonly string[]).includes(statusParam) ? (statusParam as OrderStatus) : undefined;
  const search = firstParam(params.q).slice(0, 200);
  let from = parseDateParam(firstParam(params.from));
  let to = parseDateParam(firstParam(params.to));
  if (from && to && from > to) [from, to] = [to, from];
  const page = parsePage(firstParam(params.page));

  const result = await adminListOrders({
    status,
    search: search || undefined,
    // Kalendertage am Unternehmenssitz; "bis" schliesst den genannten Tag ein.
    from: from ? startOfBusinessDay(from) : undefined,
    to: to ? startOfBusinessDay(addDays(to, 1)) : undefined,
    page,
    pageSize: PAGE_SIZE,
  });

  const filters = { status, q: search || undefined, from: from || undefined, to: to || undefined };
  const hasFilters = Object.values(filters).some((value) => value !== undefined);

  return (
    <>
      <AdminPageHeader title="Bestellungen" description="Alle Bestellungen des Shops – neueste zuerst." />

      <FilterForm action={ADMIN_ROUTES.orders} hasFilters={hasFilters} label="Bestellungen filtern">
        <Field label="Suche" className="lg:min-w-64 lg:flex-1">
          <Input name="q" type="search" defaultValue={search} placeholder="Bestellnummer oder E-Mail-Adresse" maxLength={200} />
        </Field>
        <Field label="Status" className="lg:w-56">
          <Select
            name="status"
            defaultValue={status ?? ""}
            placeholder="Alle Status"
            options={ORDER_STATUSES.map((value) => ({ value, label: STATUS_META.order[value]?.label ?? value }))}
          />
        </Field>
        <Field label="Bestellt von" className="lg:w-44">
          <Input name="from" type="date" defaultValue={from} />
        </Field>
        <Field label="Bestellt bis" className="lg:w-44">
          <Input name="to" type="date" defaultValue={to} />
        </Field>
      </FilterForm>

      {result.total === 0 ? (
        <EmptyState
          icon={<ShoppingBag />}
          title={hasFilters ? "Keine Bestellung passt zu den Filtern" : "Noch keine Bestellungen"}
          description={
            hasFilters
              ? "Passen Sie die Suche oder den Zeitraum an oder setzen Sie die Filter zurück."
              : "Sobald jemand im Shop bestellt, erscheint die Bestellung hier."
          }
        />
      ) : (
        <Table label="Bestellungen">
          <TableHeader>
            <TableRow>
              <TableHead>Nummer</TableHead>
              <TableHead>Bestellt</TableHead>
              <TableHead>Kundin / Kunde</TableHead>
              <TableHead>Lieferland</TableHead>
              <TableHead>Status</TableHead>
              <TableHead align="right">Artikel</TableHead>
              <TableHead align="right">Summe</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.map((order) => (
              <TableRow key={order.id}>
                <TableCell>
                  <Link
                    href={`${ADMIN_ROUTES.orders}/${order.id}`}
                    className="rounded-xs font-medium whitespace-nowrap text-accent underline-offset-4 hover:underline"
                  >
                    {order.number}
                  </Link>
                </TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">{formatDateTime(order.createdAt)}</TableCell>
                <TableCell>
                  <div className="flex min-w-0 flex-col">
                    <span className="font-medium text-foreground">{order.customerName}</span>
                    <span className="text-muted-foreground">
                      {order.email}
                      {order.customerType === "b2b" ? ` · ${CUSTOMER_TYPE_LABELS.b2b}` : ""}
                    </span>
                  </div>
                </TableCell>
                <TableCell className="whitespace-nowrap">{countryLabel(order.shipToCountry)}</TableCell>
                <TableCell>
                  <StatusBadge kind="order" status={order.status} />
                </TableCell>
                <TableCell align="right" className="tabular-nums">
                  {order.itemCount}
                </TableCell>
                <TableCell align="right" className="whitespace-nowrap tabular-nums">
                  <span className="font-medium">{money(order.totalCents)}</span>
                  {order.refundedCents > 0 ? <span className="block text-xs text-muted-foreground">erstattet {money(order.refundedCents)}</span> : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <ListFooter
        total={result.total}
        page={result.page}
        pageSize={result.pageSize}
        basePath={ADMIN_ROUTES.orders}
        params={filters}
        noun={["Bestellung", "Bestellungen"]}
      />
    </>
  );
}
