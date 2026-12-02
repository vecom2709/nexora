import type { Metadata } from "next";
import Link from "next/link";
import { Plus, Truck } from "lucide-react";
import { formatAge, formatInterval, formatNumber } from "@/components/admin/ops/format";
import { pagePermission } from "@/components/admin/ops/page-guard";
import { FilterBar, ResultCount } from "@/components/admin/ops/page-parts";
import { buildHref, enumParam, pageParam, param, type RawSearchParams } from "@/components/admin/ops/search-params";
import { SUPPLIER_TYPES, supplierTypeLabel } from "@/components/admin/ops/supplier-input";
import { ORDER_CHANNEL_LABELS, orderChannelOf } from "@/components/admin/ops/supplier-view";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import {
  Badge,
  EmptyState,
  Field,
  Input,
  Pagination,
  Select,
  Stat,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  buttonVariants,
} from "@/components/ui";
import { formatMoney } from "@/lib/money";
import { pageCountOf } from "@/lib/ui/pagination";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { countOpenPurchaseOrders, getSupplierStats, listAdapters, listSuppliers } from "@/server/suppliers";

export const metadata: Metadata = { title: "Lieferanten" };
export const dynamic = "force-dynamic";

const BASE = ADMIN_ROUTES.suppliers;
const PAGE_SIZE = 20;
const TYPE_VALUES = SUPPLIER_TYPES.map((type) => type.value);
const STATE_VALUES = ["active", "inactive"] as const;

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  await pagePermission("suppliers.read");
  const params = await searchParams;
  const q = param(params, "q");
  const type = enumParam(params, "type", TYPE_VALUES);
  const state = enumParam(params, "state", STATE_VALUES);
  const requestedPage = pageParam(params);

  const [all, openPurchaseOrders] = await Promise.all([listSuppliers(), countOpenPurchaseOrders()]);
  const needle = q?.toLocaleLowerCase("de");
  const filtered = all.filter((supplier) => {
    if (type && supplier.type !== type) return false;
    if (state && supplier.active !== (state === "active")) return false;
    if (needle && !`${supplier.name} ${supplier.code}`.toLocaleLowerCase("de").includes(needle)) return false;
    return true;
  });
  const pageCount = pageCountOf(filtered.length, PAGE_SIZE);
  const page = Math.min(requestedPage, pageCount);
  const visible = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const stats = await Promise.all(visible.map((supplier) => getSupplierStats(supplier.id)));

  const filterQuery = { q, type, state };
  const hasFilter = Object.values(filterQuery).some((value) => value !== undefined);
  const activeCount = all.filter((supplier) => supplier.active).length;
  const adapters = listAdapters();
  const manualOnlyCount = all.filter((supplier) => supplier.active && orderChannelOf(supplier, adapters) === "manual").length;
  const autoSyncCount = all.filter((supplier) => supplier.active && supplier.type !== "manual" && supplier.syncIntervalMinutes > 0).length;

  const newButton = (
    <Link href={`${BASE}/new`} className={buttonVariants({ variant: "primary" })}>
      <Plus aria-hidden="true" className="size-4" />
      Lieferant anlegen
    </Link>
  );

  return (
    <>
      <AdminPageHeader
        title="Lieferanten"
        description="Bezugsquellen des Sortiments: Anbindung, Feed-Abgleich von Bestand und Einkaufspreisen und der Weg, auf dem Bestellungen übermittelt werden."
        actions={newButton}
      />

      {all.length === 0 ? (
        <EmptyState
          icon={<Truck />}
          title="Noch kein Lieferant angelegt"
          description="Legen Sie den ersten Lieferanten an. Danach können Sie seinen Feed zuordnen, Artikel importieren und Bestellungen an ihn übermitteln."
          action={newButton}
        />
      ) : (
        <>
          <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Lieferanten" value={formatNumber(all.length)} hint={`${formatNumber(activeCount)} aktiv`} />
            <Stat label="Automatischer Abgleich" value={formatNumber(autoSyncCount)} hint="aktive Lieferanten mit Sync-Intervall" />
            <Stat
              label="Offene Bestellungen"
              value={formatNumber(openPurchaseOrders)}
              hint={
                openPurchaseOrders > 0 ? (
                  <Link href={buildHref(ADMIN_ROUTES.purchaseOrders, { status: "open" })} className="font-medium text-accent underline underline-offset-4">
                    Noch nicht übermittelt – anzeigen
                  </Link>
                ) : (
                  "alle übermittelt"
                )
              }
            />
            <Stat label="Manuelle Bestellung" value={formatNumber(manualOnlyCount)} hint="aktive Lieferanten ohne Bestell-E-Mail und ohne Bestell-Adapter" />
          </div>

          <FilterBar action={BASE} resetHref={BASE} active={hasFilter} label="Lieferanten filtern">
            <Field label="Suche" className="lg:col-span-2">
              <Input type="search" name="q" defaultValue={q ?? ""} placeholder="Name oder Code" maxLength={100} autoComplete="off" />
            </Field>
            <Field label="Typ">
              <Select name="type" defaultValue={type ?? ""} placeholder="Alle Typen" options={SUPPLIER_TYPES.map((t) => ({ value: t.value, label: t.label }))} />
            </Field>
            <Field label="Status">
              <Select
                name="state"
                defaultValue={state ?? ""}
                placeholder="Alle"
                options={[
                  { value: "active", label: "Aktiv" },
                  { value: "inactive", label: "Inaktiv" },
                ]}
              />
            </Field>
          </FilterBar>

          <ResultCount total={filtered.length} noun="Lieferant" nounPlural="Lieferanten" />

          {filtered.length === 0 ? (
            <EmptyState
              title="Kein Lieferant entspricht dem Filter"
              description="Ändern Sie die Suche oder setzen Sie den Filter zurück."
              action={
                <Link href={BASE} className={buttonVariants({ variant: "outline", size: "sm" })}>
                  Filter zurücksetzen
                </Link>
              }
            />
          ) : (
            <>
              <Table label="Lieferanten">
                <TableHeader>
                  <TableRow>
                    <TableHead>Lieferant</TableHead>
                    <TableHead>Typ</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead align="right">Artikel</TableHead>
                    <TableHead align="right">Lagerwert (EK)</TableHead>
                    <TableHead align="right">Bestellungen</TableHead>
                    <TableHead>Letzter Abgleich</TableHead>
                    <TableHead>Bestellweg</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visible.map((supplier, index) => {
                    const stat = stats[index];
                    const channel = orderChannelOf(supplier, adapters);
                    const unsent = (stat?.purchaseOrders.open ?? 0) + (stat?.purchaseOrders.failed ?? 0);
                    return (
                      <TableRow key={supplier.id}>
                        <TableCell>
                          <Link href={`${BASE}/${supplier.id}`} className="font-medium text-foreground underline-offset-4 hover:underline">
                            {supplier.name}
                          </Link>
                          <div className="font-mono text-xs text-muted-foreground">{supplier.code}</div>
                        </TableCell>
                        <TableCell>
                          {supplierTypeLabel(supplier.type)}
                          {supplier.type !== "manual" ? (
                            <div className="text-xs text-muted-foreground">Abgleich: {formatInterval(supplier.syncIntervalMinutes)}</div>
                          ) : null}
                        </TableCell>
                        <TableCell>{supplier.active ? <Badge tone="success" dot>Aktiv</Badge> : <Badge dot>Inaktiv</Badge>}</TableCell>
                        <TableCell align="right" className="tabular-nums">
                          {stat ? (
                            <>
                              {formatNumber(stat.activeProductCount)}
                              <span className="text-muted-foreground"> / {formatNumber(stat.productCount)}</span>
                              <div className="text-xs text-muted-foreground">aktiv / gesamt</div>
                            </>
                          ) : (
                            "–"
                          )}
                        </TableCell>
                        <TableCell align="right" className="tabular-nums">
                          {stat ? formatMoney(stat.stockCostCents, "de") : "–"}
                        </TableCell>
                        <TableCell align="right" className="tabular-nums">
                          {stat ? (
                            <Link
                              href={buildHref(ADMIN_ROUTES.purchaseOrders, { supplier: supplier.id })}
                              className="underline-offset-4 hover:underline"
                              aria-label={`${stat.purchaseOrders.total} Bestellungen bei ${supplier.name} anzeigen`}
                            >
                              {formatNumber(stat.purchaseOrders.total)}
                            </Link>
                          ) : (
                            "–"
                          )}
                          {unsent > 0 ? <div className="text-xs font-medium text-warning">{formatNumber(unsent)} offen</div> : null}
                        </TableCell>
                        <TableCell>
                          {stat?.lastSync ? (
                            <>
                              <StatusBadge kind="sync" status={stat.lastSync.status} />
                              <div className="mt-1 text-xs text-muted-foreground">{formatAge(stat.lastSync.finishedAt ?? stat.lastSync.startedAt)}</div>
                            </>
                          ) : (
                            <span className="text-muted-foreground">{supplier.type === "manual" ? "–" : "Noch nie"}</span>
                          )}
                        </TableCell>
                        <TableCell>
                          {ORDER_CHANNEL_LABELS[channel]}
                          <div className="text-xs text-muted-foreground">{supplier.autoForward ? "automatisch" : "nach Freigabe"}</div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              <Pagination page={page} pageCount={pageCount} hrefFor={(p) => buildHref(BASE, { ...filterQuery, page: p })} className="mt-6" />
            </>
          )}
        </>
      )}
    </>
  );
}
