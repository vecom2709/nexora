import type { Metadata } from "next";
import Link from "next/link";
import { PackageSearch } from "lucide-react";
import { formatDateTime, formatNumber, truncate } from "@/components/admin/ops/format";
import { purchaseOrderCancelReasonLabel, sentViaLabel } from "@/components/admin/ops/labels";
import { pagePermission } from "@/components/admin/ops/page-guard";
import { FilterBar, ResultCount, Section } from "@/components/admin/ops/page-parts";
import { buildHref, enumParam, pageParam, param, uuidParam, type RawSearchParams } from "@/components/admin/ops/search-params";
import { TrackingImportForm } from "@/components/admin/ops/upload-forms";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import {
  Alert,
  EmptyState,
  Field,
  Input,
  Pagination,
  Select,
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
import { STATUS_META } from "@/lib/ui/status";
import { getAdminTranslations } from "@/i18n/admin";
import { listPurchaseOrders, listSuppliers, type PurchaseOrderStatus } from "@/server/suppliers";

/** Sperrgruende des Control Centers aus lastError ("control: a, b"). */
function controlReasons(lastError: string | null): string[] {
  if (!lastError?.startsWith("control:")) return [];
  return lastError
    .slice("control:".length)
    .split(",")
    .map((r) => r.trim())
    .filter((r) => /^[a-z_]+$/.test(r));
}

export const metadata: Metadata = { title: "Lieferantenbestellungen" };
export const dynamic = "force-dynamic";

const BASE = ADMIN_ROUTES.purchaseOrders;
const PAGE_SIZE = 25;
const STATUSES = ["pending", "sent", "confirmed", "shipped", "delivered", "cancelled", "failed"] as const satisfies readonly PurchaseOrderStatus[];
/** Sammelfilter: "open" = noch nicht uebermittelt, "transit" = uebermittelt, aber noch nicht versendet. */
const GROUPS = { open: ["pending", "failed"], transit: ["sent", "confirmed"] } as const satisfies Record<string, readonly PurchaseOrderStatus[]>;
const STATUS_VALUES = ["open", "transit", ...STATUSES] as const;

export default async function PurchaseOrdersPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  await pagePermission("suppliers.read");
  const tControl = await getAdminTranslations("control");
  const params = await searchParams;
  const q = param(params, "q")?.slice(0, 100);
  const status = enumParam(params, "status", STATUS_VALUES);
  const supplierId = uuidParam(params, "supplier");
  const orderId = uuidParam(params, "order");
  const page = pageParam(params);

  const statusFilter: PurchaseOrderStatus | PurchaseOrderStatus[] | undefined =
    status === undefined ? undefined : status === "open" || status === "transit" ? [...GROUPS[status]] : status;

  const [result, unsent, suppliers] = await Promise.all([
    listPurchaseOrders({ status: statusFilter, supplierId, orderId, search: q, page, pageSize: PAGE_SIZE }),
    listPurchaseOrders({ status: [...GROUPS.open], page: 1, pageSize: 1 }),
    listSuppliers(),
  ]);
  const pageCount = pageCountOf(result.total, PAGE_SIZE);
  const filterQuery = { q, status, supplier: supplierId, order: orderId };
  const hasFilter = Object.values(filterQuery).some((value) => value !== undefined);
  const supplierOptions = suppliers.map((supplier) => ({ value: supplier.id, label: `${supplier.name} (${supplier.code})` }));

  return (
    <>
      <AdminPageHeader
        title="Lieferantenbestellungen"
        description="Aus jeder bezahlten Kundenbestellung entsteht je Lieferant eine Bestellung. Hier übermitteln Sie sie, erfassen Sendungen und behalten die Einkaufskosten im Blick."
      />

      {unsent.total > 0 && status !== "open" ? (
        <Alert
          tone="warning"
          className="mb-6"
          title={unsent.total === 1 ? "1 Bestellung ist noch nicht an den Lieferanten übermittelt" : `${formatNumber(unsent.total)} Bestellungen sind noch nicht an den Lieferanten übermittelt`}
          action={
            <Link href={buildHref(BASE, { status: "open" })} className="text-sm font-medium text-foreground underline underline-offset-4">
              Offene Bestellungen anzeigen
            </Link>
          }
        >
          Offene und fehlgeschlagene Bestellungen warten auf die Übermittlung oder auf eine manuelle Bestellung beim Lieferanten.
        </Alert>
      ) : null}

      <FilterBar action={BASE} resetHref={BASE} active={hasFilter} label="Lieferantenbestellungen filtern">
        <Field label="Suche" hint="Bestellnummer, Kundenbestellung oder Auftragsnummer des Lieferanten" className="lg:col-span-2">
          <Input type="search" name="q" defaultValue={q ?? ""} maxLength={100} autoComplete="off" />
        </Field>
        <Field label="Status">
          <Select name="status" defaultValue={status ?? ""} placeholder="Alle Status">
            <optgroup label="Zusammengefasst">
              <option value="open">Noch nicht übermittelt</option>
              <option value="transit">Übermittelt, noch nicht versendet</option>
            </optgroup>
            <optgroup label="Einzelner Status">
              {STATUSES.map((value) => (
                <option key={value} value={value}>
                  {STATUS_META.purchaseOrder[value]?.label ?? value}
                </option>
              ))}
            </optgroup>
          </Select>
        </Field>
        <Field label="Lieferant">
          <Select name="supplier" defaultValue={supplierId ?? ""} placeholder="Alle Lieferanten" options={supplierOptions} />
        </Field>
        {orderId ? <input type="hidden" name="order" value={orderId} /> : null}
      </FilterBar>

      {orderId ? (
        <p className="mb-3 text-sm text-muted-foreground">
          Angezeigt werden nur die Lieferantenbestellungen einer Kundenbestellung.{" "}
          <Link href={`${ADMIN_ROUTES.orders}/${orderId}`} className="font-medium text-accent underline underline-offset-4">
            Zur Kundenbestellung
          </Link>
        </p>
      ) : null}

      <ResultCount total={result.total} noun="Lieferantenbestellung" nounPlural="Lieferantenbestellungen" />

      {result.items.length === 0 ? (
        <EmptyState
          icon={<PackageSearch />}
          title={hasFilter ? "Keine Lieferantenbestellung entspricht dem Filter" : "Noch keine Lieferantenbestellungen"}
          description={
            hasFilter
              ? "Ändern Sie die Suche oder setzen Sie den Filter zurück."
              : "Lieferantenbestellungen entstehen automatisch, sobald eine Kundenbestellung bezahlt ist und ihre Artikel einem Lieferanten zugeordnet sind."
          }
          action={
            hasFilter ? (
              <Link href={BASE} className={buttonVariants({ variant: "outline", size: "sm" })}>
                Filter zurücksetzen
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          <Table label="Lieferantenbestellungen">
            <TableHeader>
              <TableRow>
                <TableHead>Nummer</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Lieferant</TableHead>
                <TableHead>Kundenbestellung</TableHead>
                <TableHead>Übermittelt</TableHead>
                <TableHead>Auftragsnr. Lieferant</TableHead>
                <TableHead align="right">Kosten</TableHead>
                <TableHead>Angelegt</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.items.map((po) => {
                // Fehlermeldung nur bei fehlgeschlagener Uebermittlung; bei Stornierung der (lesbare) Stornogrund.
                const note = po.status === "failed" ? po.lastError : po.status === "cancelled" ? purchaseOrderCancelReasonLabel(po.cancelReason) : null;
                return (
                <TableRow key={po.id}>
                  <TableCell>
                    <Link href={`${BASE}/${po.id}`} className="font-mono text-sm font-medium text-foreground underline-offset-4 hover:underline">
                      {po.number}
                    </Link>
                  </TableCell>
                  <TableCell className="max-w-72">
                    <StatusBadge kind="purchaseOrder" status={po.status} />
                    {note && controlReasons(note).length === 0 ? <div className="mt-1 text-xs break-words text-muted-foreground">{truncate(note, 120)}</div> : null}
                    {controlReasons(po.lastError).length > 0 && (po.status === "pending" || po.status === "failed") ? (
                      <div className="mt-1 text-xs break-words text-warning">
                        {controlReasons(po.lastError)
                          .map((r) => (tControl.has(`reasons.${r}`) ? tControl(`reasons.${r}`) : r))
                          .join(" · ")}
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <Link href={`${ADMIN_ROUTES.suppliers}/${po.supplierId}`} className="underline-offset-4 hover:underline">
                      {po.supplierName}
                    </Link>
                    <div className="font-mono text-xs text-muted-foreground">{po.supplierCode}</div>
                  </TableCell>
                  <TableCell>
                    <Link href={`${ADMIN_ROUTES.orders}/${po.orderId}`} className="font-mono text-sm underline-offset-4 hover:underline">
                      {po.orderNumber}
                    </Link>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {po.sentAt ? (
                      <>
                        {formatDateTime(po.sentAt)}
                        <div className="text-xs text-muted-foreground">{sentViaLabel(po.sentVia)}</div>
                      </>
                    ) : (
                      <span className="text-muted-foreground">–</span>
                    )}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{po.supplierReference ?? "–"}</TableCell>
                  <TableCell align="right" className="whitespace-nowrap tabular-nums">
                    {formatMoney(po.costCents + po.shippingCostCents, "de")}
                    {po.shippingCostCents > 0 ? (
                      <div className="text-xs text-muted-foreground">davon {formatMoney(po.shippingCostCents, "de")} Versand</div>
                    ) : null}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{formatDateTime(po.createdAt)}</TableCell>
                </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <Pagination page={page} pageCount={pageCount} hrefFor={(p) => buildHref(BASE, { ...filterQuery, page: p })} className="mt-6" />
        </>
      )}

      {suppliers.length > 0 ? (
        <Section
          id="tracking-import"
          title="Sendungsdaten importieren"
          description="Übernimmt Sendungsnummern aus einer CSV-Datei des Lieferanten. Die Zeilen werden über die Bestellnummer oder die Auftragsnummer des Lieferanten zugeordnet; Spalten für Paketdienst, Sendungsnummer, Tracking-URL und Versanddatum werden automatisch erkannt. Bereits erfasste Sendungen werden übersprungen."
          className="mt-8"
        >
          <TrackingImportForm suppliers={supplierOptions} defaultSupplierId={supplierId} />
        </Section>
      ) : null}
    </>
  );
}
