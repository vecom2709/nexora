import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Download, ExternalLink } from "lucide-react";
import { z } from "zod";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { ActionButton } from "@/components/admin/commerce/action-button";
import { Panel } from "@/components/admin/commerce/list-parts";
import { CancelOrderForm, OrderNoteForm, RefundForm } from "@/components/admin/commerce/order-forms";
import { formatDateTime } from "@/components/admin/commerce/lib/dates";
import { formatBp } from "@/components/admin/commerce/lib/forms";
import { requirePermissionPage } from "@/components/admin/commerce/lib/guard";
import {
  countryLabel,
  CUSTOMER_TYPE_LABELS,
  INVOICE_TYPE_LABELS,
  LOCALE_LABELS,
  SENT_VIA_LABELS,
  TAX_REGIME_LABELS,
  TAX_TREATMENT_LABELS,
} from "@/components/admin/commerce/lib/labels";
import { purchaseOrderCancelReasonLabel } from "@/components/admin/ops/labels";
import { Alert } from "@/components/ui/alert";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { DataList } from "@/components/ui/data-display";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { AddressSnapshot } from "@/db/schema";
import { isLocale } from "@/lib/countries";
import { formatMoney } from "@/lib/money";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { adminGetOrder } from "@/server/orders";
import { stripeMode } from "@/server/payments";
import { cancelOrderAction, markDeliveredAction, refundOrderAction, resendConfirmationAction, saveOrderNoteAction } from "../actions";
import { can } from "@/lib/permissions";

export const metadata: Metadata = { title: "Bestellung" };

const money = (cents: number) => formatMoney(cents, "de");
const linkClass = "rounded-xs font-medium text-accent underline-offset-4 hover:underline";
const mono = "font-mono text-[0.8125rem] break-all";

const CANCEL_REASON_LABELS: Record<string, string> = {
  timeout: "Zahlung nicht rechtzeitig eingegangen",
  admin: "Durch die Verwaltung storniert",
  superseded: "Durch eine neue Bestellung ersetzt",
  stripe_session_expired: "Zahlungssitzung abgelaufen",
};

/** Sendungslinks stammen von Lieferanten: nur http(s) wird verlinkt. */
function safeExternalUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function Address({ address }: { address: AddressSnapshot }) {
  return (
    <address className="text-sm leading-relaxed text-foreground not-italic">
      <span className="font-medium">{address.name}</span>
      {address.company ? <span className="block">{address.company}</span> : null}
      <span className="block">{address.line1}</span>
      {address.line2 ? <span className="block">{address.line2}</span> : null}
      <span className="block">
        {address.postalCode} {address.city}
        {address.province ? ` (${address.province})` : ""}
      </span>
      <span className="block">{countryLabel(address.country)}</span>
      {address.phone ? <span className="block text-muted-foreground">Tel. {address.phone}</span> : null}
    </address>
  );
}

function sameAddress(a: AddressSnapshot, b: AddressSnapshot): boolean {
  const norm = (x: AddressSnapshot) =>
    [x.name, x.company ?? "", x.line1, x.line2 ?? "", x.postalCode, x.city, x.province ?? "", x.country, x.phone ?? ""].join("|");
  return norm(a) === norm(b);
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="px-5 pb-5 text-sm text-muted-foreground">{children}</p>;
}

export default async function AdminOrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePermissionPage("orders.read");
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const detail = await adminGetOrder(id);
  if (!detail) notFound();
  const { order, items, payments, refunds, purchaseOrders, shipments, invoices, margin } = detail;

  const canWrite = can(user.role, "orders.write");
  const canRefund = can(user.role, "refunds.create");
  const mode = stripeMode();

  // Erstattbarer Rest, gerechnet wie im Zahlungsmodul (das beim Ausloesen verbindlich prueft).
  const payment = [...payments]
    .filter((p) => p.status === "succeeded" || p.status === "partially_refunded" || p.status === "refunded")
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  const reservedCents = Math.max(
    refunds.filter((r) => r.status !== "failed").reduce((sum, r) => sum + r.amountCents, 0),
    order.refundedCents,
  );
  const refundableCents = payment ? Math.max(payment.amountCents - reservedCents, 0) : 0;
  const pendingRefunds = refunds.filter((r) => r.status === "pending");

  const canCancel = order.status === "pending_payment" || (order.status === "refunded" && order.shippedAt === null);
  const canMarkDelivered = order.shippedAt !== null && order.deliveredAt === null && order.status !== "cancelled";
  const canResend = order.paidAt !== null;
  const billingDiffers = !sameAddress(order.billingAddress, order.shippingAddress);
  const itemsGrossCents = items.reduce((sum, item) => sum + item.grossCents, 0);
  const totalWeight = items.reduce((sum, item) => sum + item.weightGrams * item.quantity, 0);

  return (
    <>
      <AdminPageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            Bestellung {order.number}
            <StatusBadge kind="order" status={order.status} />
          </span>
        }
        description={`Bestellt am ${formatDateTime(order.createdAt)} · ${order.email}`}
        breadcrumbs={[{ label: "Bestellungen", href: ADMIN_ROUTES.orders }, { label: order.number }]}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
          {order.status === "cancelled" ? (
            <Alert tone="danger" title="Diese Bestellung ist storniert">
              {formatDateTime(order.cancelledAt)}
              {order.cancelReason ? ` · Grund: ${CANCEL_REASON_LABELS[order.cancelReason] ?? order.cancelReason}` : ""}
            </Alert>
          ) : null}

          <Panel title="Positionen" description={`${items.length} ${items.length === 1 ? "Position" : "Positionen"} · Gesamtgewicht ${totalWeight.toLocaleString("de-DE")} g`} flush>
            <Table label="Positionen der Bestellung" wrapperClassName="rounded-none border-x-0 border-b-0">
              <TableHeader>
                <TableRow>
                  <TableHead>Artikel</TableHead>
                  <TableHead align="right">Menge</TableHead>
                  <TableHead align="right">Einzelpreis</TableHead>
                  <TableHead align="right">USt.</TableHead>
                  <TableHead align="right">Netto</TableHead>
                  <TableHead align="right">Brutto</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>
                      <div className="flex min-w-48 flex-col">
                        {item.productId ? (
                          <Link href={`${ADMIN_ROUTES.products}/${item.productId}`} className={linkClass}>
                            {item.name}
                          </Link>
                        ) : (
                          <span className="font-medium">{item.name}</span>
                        )}
                        <span className="text-muted-foreground">
                          {item.variantTitle ? `${item.variantTitle} · ` : ""}
                          <span className="font-mono text-[0.8125rem]">{item.sku}</span>
                        </span>
                        <span className="text-xs text-muted-foreground">Einkauf {money(item.unitCostCents)} je Stück</span>
                      </div>
                    </TableCell>
                    <TableCell align="right" className="tabular-nums">
                      {item.quantity}
                    </TableCell>
                    <TableCell align="right" className="whitespace-nowrap tabular-nums">
                      {money(item.unitGrossCents)}
                    </TableCell>
                    <TableCell align="right" className="whitespace-nowrap tabular-nums">
                      {formatBp(item.vatRateBp)}
                    </TableCell>
                    <TableCell align="right" className="whitespace-nowrap tabular-nums">
                      {money(item.netCents)}
                    </TableCell>
                    <TableCell align="right" className="font-medium whitespace-nowrap tabular-nums">
                      {money(item.grossCents)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={5} align="right" className="text-muted-foreground">
                    Positionen brutto (nach Rabatt)
                  </TableCell>
                  <TableCell align="right" className="font-medium whitespace-nowrap tabular-nums">
                    {money(itemsGrossCents)}
                  </TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </Panel>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <Panel title="Summen">
              <DataList
                items={[
                  { label: "Positionen netto", value: money(order.itemsNetCents) },
                  ...(order.discountNetCents > 0
                    ? [{ label: `Rabatt netto${order.discountCode ? ` (${order.discountCode})` : ""}`, value: `−${money(order.discountNetCents)}` }]
                    : []),
                  { label: `Versand netto${order.shippingMethodName ? ` (${order.shippingMethodName})` : ""}`, value: money(order.shippingNetCents) },
                  { label: "Umsatzsteuer", value: money(order.taxCents) },
                  { label: "Gesamtsumme", value: <span className="text-base">{money(order.totalCents)}</span> },
                  ...(order.refundedCents > 0 ? [{ label: "Davon erstattet", value: `−${money(order.refundedCents)}` }] : []),
                ]}
              />
            </Panel>

            <Panel title="Steuerbehandlung" description={TAX_TREATMENT_LABELS[order.taxTreatment] ?? order.taxTreatment}>
              <DataList
                items={[
                  { label: "Steuerregime", value: TAX_REGIME_LABELS[order.taxRegime] ?? order.taxRegime },
                  { label: "Steuerland", value: countryLabel(order.taxCountry) },
                  ...order.taxBreakdown.map((line, index) => ({
                    key: `rate-${index}`,
                    label: `${formatBp(line.rateBp)} auf ${money(line.netCents)}`,
                    value: money(line.vatCents),
                  })),
                ]}
              />
            </Panel>
          </div>

          <Panel title="Zahlungen" flush>
            {payments.length === 0 ? (
              <Empty>Zu dieser Bestellung ist noch keine Zahlung eingegangen.</Empty>
            ) : (
              <Table label="Zahlungen" wrapperClassName="rounded-none border-x-0 border-b-0">
                <TableHeader>
                  <TableRow>
                    <TableHead>Datum</TableHead>
                    <TableHead>Zahlungsart</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead align="right">Gebühr</TableHead>
                    <TableHead align="right">Betrag</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payments.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="whitespace-nowrap">{formatDateTime(p.createdAt)}</TableCell>
                      <TableCell>
                        <div className="flex flex-col gap-0.5">
                          <span className="flex flex-wrap items-center gap-2">
                            {p.provider === "stripe" ? "Stripe" : p.provider}
                            {p.method ? ` · ${p.method}` : ""}
                            <Badge tone={p.livemode ? "success" : "warning"}>{p.livemode ? "Live" : "Test"}</Badge>
                          </span>
                          {p.stripePaymentIntentId ? <span className={`${mono} text-muted-foreground`}>{p.stripePaymentIntentId}</span> : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <StatusBadge kind="payment" status={p.status} />
                      </TableCell>
                      <TableCell align="right" className="whitespace-nowrap tabular-nums">
                        {p.feeCents === null ? <span className="text-muted-foreground">noch offen</span> : money(p.feeCents)}
                      </TableCell>
                      <TableCell align="right" className="font-medium whitespace-nowrap tabular-nums">
                        {money(p.amountCents)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Panel>

          <Panel title="Erstattungen" flush>
            {refunds.length === 0 ? (
              <Empty>Es wurde nichts erstattet.</Empty>
            ) : (
              <Table label="Erstattungen" wrapperClassName="rounded-none border-x-0 border-b-0">
                <TableHeader>
                  <TableRow>
                    <TableHead>Datum</TableHead>
                    <TableHead>Grund</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead align="right">Betrag</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {refunds.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="whitespace-nowrap">{formatDateTime(r.createdAt)}</TableCell>
                      <TableCell>
                        <div className="flex flex-col gap-0.5">
                          <span>{r.reason ?? "–"}</span>
                          {r.stripeRefundId ? <span className={`${mono} text-muted-foreground`}>{r.stripeRefundId}</span> : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <StatusBadge kind="refund" status={r.status} />
                      </TableCell>
                      <TableCell align="right" className="font-medium whitespace-nowrap tabular-nums">
                        {money(r.amountCents)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Panel>

          <Panel title="Lieferantenbestellungen" flush>
            {purchaseOrders.length === 0 ? (
              <Empty>
                {order.paidAt === null
                  ? "Lieferantenbestellungen entstehen nach Zahlungseingang."
                  : "Für diese Bestellung wurde noch keine Lieferantenbestellung angelegt."}
              </Empty>
            ) : (
              <Table label="Lieferantenbestellungen" wrapperClassName="rounded-none border-x-0 border-b-0">
                <TableHeader>
                  <TableRow>
                    <TableHead>Nummer</TableHead>
                    <TableHead>Lieferant</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Übermittelt</TableHead>
                    <TableHead align="right">Kosten</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {purchaseOrders.map((po) => (
                    <TableRow key={po.id}>
                      <TableCell>
                        <Link href={`${ADMIN_ROUTES.purchaseOrders}/${po.id}`} className={`${linkClass} whitespace-nowrap`}>
                          {po.number}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col gap-0.5">
                          <span>{po.supplierName ?? "–"}</span>
                          {po.supplierReference ? <span className="text-muted-foreground">Referenz {po.supplierReference}</span> : null}
                          {po.status === "failed" && po.lastError ? <span className="text-danger">{po.lastError.slice(0, 200)}</span> : null}
                          {po.status === "cancelled" ? (
                            <span className="text-muted-foreground">Storniert: {purchaseOrderCancelReasonLabel(po.cancelReason) ?? "kein Grund angegeben"}</span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <StatusBadge kind="purchaseOrder" status={po.status} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {po.sentAt ? `${formatDateTime(po.sentAt)}${po.sentVia ? ` · ${SENT_VIA_LABELS[po.sentVia] ?? po.sentVia}` : ""}` : "–"}
                      </TableCell>
                      <TableCell align="right" className="whitespace-nowrap tabular-nums">
                        {money(po.costCents)}
                        {po.shippingCostCents > 0 ? <span className="block text-xs text-muted-foreground">+ Versand {money(po.shippingCostCents)}</span> : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Panel>

          <Panel title="Sendungen" flush>
            {shipments.length === 0 ? (
              <Empty>Es wurde noch keine Sendung erfasst.</Empty>
            ) : (
              <Table label="Sendungen" wrapperClassName="rounded-none border-x-0 border-b-0">
                <TableHeader>
                  <TableRow>
                    <TableHead>Versendet</TableHead>
                    <TableHead>Versanddienst</TableHead>
                    <TableHead>Sendungsnummer</TableHead>
                    <TableHead>Zugestellt</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shipments.map((shipment) => {
                    const url = safeExternalUrl(shipment.trackingUrl);
                    return (
                      <TableRow key={shipment.id}>
                        <TableCell className="whitespace-nowrap">{formatDateTime(shipment.shippedAt)}</TableCell>
                        <TableCell>{shipment.carrier ?? "–"}</TableCell>
                        <TableCell>
                          {shipment.trackingNumber ? (
                            url ? (
                              <a href={url} target="_blank" rel="noopener noreferrer" className={`${linkClass} inline-flex items-center gap-1.5`}>
                                <span className="font-mono text-[0.8125rem]">{shipment.trackingNumber}</span>
                                <ExternalLink aria-hidden="true" className="size-3.5" />
                                <span className="sr-only">(öffnet die Sendungsverfolgung in einem neuen Tab)</span>
                              </a>
                            ) : (
                              <span className="font-mono text-[0.8125rem]">{shipment.trackingNumber}</span>
                            )
                          ) : (
                            "–"
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">{formatDateTime(shipment.deliveredAt)}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </Panel>

          <Panel title="Dokumente" description="Rechnungen, Gutschriften und Zahlungsbelege zu dieser Bestellung." flush>
            {invoices.length === 0 ? (
              <Empty>
                {order.paidAt === null ? "Das Dokument wird nach Zahlungseingang erstellt." : "Das Dokument wurde noch nicht erstellt (der Job läuft im Hintergrund)."}
              </Empty>
            ) : (
              <Table label="Dokumente" wrapperClassName="rounded-none border-x-0 border-b-0">
                <TableHeader>
                  <TableRow>
                    <TableHead>Nummer</TableHead>
                    <TableHead>Art</TableHead>
                    <TableHead>Ausgestellt</TableHead>
                    <TableHead>SdI</TableHead>
                    <TableHead align="right">Summe</TableHead>
                    <TableHead align="right">
                      <span className="sr-only">Download</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {invoices.map((invoice) => (
                    <TableRow key={invoice.id}>
                      <TableCell>
                        <Link href={`${ADMIN_ROUTES.invoices}/${invoice.id}`} className={`${linkClass} whitespace-nowrap`}>
                          {invoice.fullNumber}
                        </Link>
                      </TableCell>
                      <TableCell>{INVOICE_TYPE_LABELS[invoice.type] ?? invoice.type}</TableCell>
                      <TableCell className="whitespace-nowrap">{formatDateTime(invoice.issuedAt)}</TableCell>
                      <TableCell>
                        <StatusBadge kind="sdi" status={invoice.sdiStatus} />
                      </TableCell>
                      <TableCell align="right" className="whitespace-nowrap tabular-nums">
                        {money(invoice.totalCents)}
                      </TableCell>
                      <TableCell align="right">
                        {/* Route Handler: bewusst <a>, damit der Browser die Datei laedt und nichts vorab geladen wird. */}
                        <a
                          href={`${ADMIN_ROUTES.orders}/${order.id}/invoice/${invoice.id}`}
                          className={buttonVariants({ variant: "outline", size: "sm" })}
                          aria-label={`${invoice.fullNumber} als PDF herunterladen`}
                        >
                          <Download aria-hidden="true" className="size-4" />
                          PDF
                        </a>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Panel>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          {canWrite ? (
          <Panel title="Aktionen">
            <div className="flex flex-col gap-3">
              <ActionButton
                action={resendConfirmationAction}
                fields={{ orderId: order.id }}
                successMessage="Bestellbestätigung wird erneut gesendet."
                disabled={!canResend}
                fullWidth
              >
                Bestellbestätigung erneut senden
              </ActionButton>
              {canResend ? null : <p className="text-sm text-muted-foreground">Die Bestätigung wird erst nach Zahlungseingang versendet.</p>}
              {canMarkDelivered ? (
                <ActionButton
                  action={markDeliveredAction}
                  fields={{ orderId: order.id }}
                  successMessage="Als zugestellt markiert."
                  confirm={{
                    title: "Als zugestellt markieren?",
                    description: "Die Bestellung gilt danach als abgeschlossen. Das lässt sich nicht rückgängig machen.",
                    confirmLabel: "Als zugestellt markieren",
                    variant: "primary",
                  }}
                  fullWidth
                >
                  Als zugestellt markieren
                </ActionButton>
              ) : null}
            </div>
          </Panel>
          ) : null}

          <Panel title="Kundin / Kunde">
            <DataList
              layout="stacked"
              items={[
                { label: "E-Mail-Adresse", value: <span className="break-all">{order.email}</span> },
                {
                  label: "Kundentyp",
                  value: `${CUSTOMER_TYPE_LABELS[order.customerType] ?? order.customerType}${order.userId ? " · mit Kundenkonto" : " · Gastbestellung"}`,
                },
                { label: "Sprache", value: isLocale(order.locale) ? LOCALE_LABELS[order.locale] : order.locale },
                ...(order.vatNumber
                  ? [
                      {
                        label: "USt-IdNr.",
                        value: (
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[0.8125rem]">{order.vatNumber}</span>
                            <Badge tone={order.vatNumberValidated ? "success" : "warning"}>
                              {order.vatNumberValidated ? "VIES bestätigt" : "nicht bestätigt"}
                            </Badge>
                          </span>
                        ),
                      },
                    ]
                  : []),
                ...(order.codiceFiscale ? [{ label: "Codice fiscale", value: <span className="font-mono text-[0.8125rem]">{order.codiceFiscale}</span> }] : []),
                ...(order.sdiCode ? [{ label: "SdI-Code", value: <span className="font-mono text-[0.8125rem]">{order.sdiCode}</span> }] : []),
                ...(order.pec ? [{ label: "PEC", value: <span className="break-all">{order.pec}</span> }] : []),
                { label: "Rechnung gewünscht", value: order.invoiceRequested ? "Ja" : "Nein" },
                ...(order.customerNote ? [{ label: "Anmerkung zur Bestellung", value: <span className="font-normal whitespace-pre-line">{order.customerNote}</span> }] : []),
              ]}
            />
          </Panel>

          <Panel title={billingDiffers ? "Lieferadresse" : "Liefer- und Rechnungsadresse"}>
            <Address address={order.shippingAddress} />
            {billingDiffers ? (
              <div className="mt-5 border-t border-border pt-5">
                <h3 className="mb-2 text-sm font-semibold text-foreground">Rechnungsadresse</h3>
                <Address address={order.billingAddress} />
              </div>
            ) : null}
          </Panel>

          <Panel title="Verlauf">
            <DataList
              items={[
                { label: "Bestellt", value: formatDateTime(order.createdAt) },
                { label: "Bezahlt", value: formatDateTime(order.paidAt) },
                { label: "Versendet", value: formatDateTime(order.shippedAt) },
                { label: "Zugestellt", value: formatDateTime(order.deliveredAt) },
                ...(order.cancelledAt ? [{ label: "Storniert", value: formatDateTime(order.cancelledAt) }] : []),
              ]}
            />
          </Panel>

          <Panel title="Marge" description="Netto-Erlös abzüglich Erstattungen, Wareneinsatz, Lieferantenversand und Zahlungsgebühr.">
            <DataList
              items={[
                { label: "Netto-Erlös", value: money(margin.revenueNetCents) },
                ...(margin.refundedNetCents > 0 ? [{ label: "Erstattungen netto", value: `−${money(margin.refundedNetCents)}` }] : []),
                { label: "Wareneinsatz", value: `−${money(margin.costOfGoodsCents)}` },
                { label: "Lieferantenversand", value: `−${money(margin.supplierShippingCents)}` },
                { label: "Zahlungsgebühr", value: `−${money(margin.paymentFeeCents)}` },
                {
                  label: "Marge",
                  value: (
                    <span className={margin.marginCents < 0 ? "text-danger" : undefined}>
                      {money(margin.marginCents)} · {formatBp(margin.marginBp)}
                    </span>
                  ),
                },
              ]}
            />
          </Panel>

          <Panel title="Interne Notiz">
            {canWrite ? (
              <OrderNoteForm action={saveOrderNoteAction} orderId={order.id} note={order.internalNote ?? ""} />
            ) : (
              <p className="text-sm whitespace-pre-line text-muted-foreground">{order.internalNote ?? "Keine Notiz."}</p>
            )}
          </Panel>

          {payment ? (
            <Panel title="Erstattung" description="Teil- oder Vollbetrag über Stripe zurückzahlen.">
              {pendingRefunds.length > 0 ? (
                <Alert tone="info" className="mb-4">
                  {pendingRefunds.length === 1 ? "Eine Erstattung wartet" : `${pendingRefunds.length} Erstattungen warten`} auf die Bestätigung durch Stripe.
                </Alert>
              ) : null}
              {!canRefund ? (
                <p className="text-sm text-muted-foreground">Für Erstattungen fehlt die Berechtigung (refunds.create).</p>
              ) : mode === "unconfigured" ? (
                <Alert tone="danger">Stripe ist nicht konfiguriert – Erstattungen sind derzeit nicht möglich.</Alert>
              ) : refundableCents <= 0 ? (
                <p className="text-sm text-muted-foreground">Der gezahlte Betrag ist vollständig erstattet bzw. zur Erstattung vorgemerkt.</p>
              ) : (
                <RefundForm action={refundOrderAction} orderId={order.id} refundableCents={refundableCents} live={mode === "live"} />
              )}
            </Panel>
          ) : null}

          {!canWrite ? null : canCancel ? (
            <Panel
              title="Stornieren"
              description={
                order.status === "pending_payment"
                  ? "Die Bestellung ist noch nicht bezahlt und kann sofort storniert werden."
                  : "Die Bestellung ist vollständig erstattet und noch nicht versendet."
              }
            >
              <CancelOrderForm action={cancelOrderAction} orderId={order.id} unpaid={order.status === "pending_payment"} />
            </Panel>
          ) : order.paidAt !== null && order.shippedAt === null && order.status !== "cancelled" ? (
            <Panel title="Stornieren">
              <p className="text-sm text-muted-foreground">
                Eine bezahlte Bestellung muss zuerst vollständig erstattet werden. Danach kann sie hier storniert werden.
              </p>
            </Panel>
          ) : null}
        </div>
      </div>
    </>
  );
}
