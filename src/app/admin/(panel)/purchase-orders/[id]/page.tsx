import type { Metadata } from "next";
import Link from "next/link";
import { notFound, unstable_rethrow } from "next/navigation";
import { Download } from "lucide-react";
import {
  cancelPurchaseOrderAction,
  confirmPurchaseOrderAction,
  markSentManuallyAction,
  recordShipmentAction,
  sendPurchaseOrderAction,
} from "@/app/admin/(panel)/purchase-orders/actions";
import { PurchaseOrderControlSection } from "@/components/admin/control/purchase-order-check";
import type { AdminLang } from "@/components/admin/dashboard/format";
import { ConfigForm, ActionButton } from "@/components/admin/ops/action-form";
import { formatDate, formatDateTime, formatNumber } from "@/components/admin/ops/format";
import { purchaseOrderCancelReasonLabel, sentViaLabel } from "@/components/admin/ops/labels";
import { pagePermission } from "@/components/admin/ops/page-guard";
import { CodeText, Section } from "@/components/admin/ops/page-parts";
import { isUuid } from "@/components/admin/ops/search-params";
import { OTHER_CARRIER } from "@/components/admin/ops/shipment-input";
import { ORDER_CHANNEL_LABELS } from "@/components/admin/ops/supplier-view";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import {
  Alert,
  DataList,
  EmptyState,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
  buttonVariants,
} from "@/components/ui";
import { countryName } from "@/lib/countries";
import { formatMoney } from "@/lib/money";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { can } from "@/lib/permissions";
import { checkPurchaseOrderAllowed, listControlEvents, type PurchaseOrderCheck } from "@/server/control";
import { carrierLabel, getPurchaseOrder, listSupportedCarriers } from "@/server/suppliers";

/** Pruefergebnis des Control Centers (wie bei automatischer Uebermittlung); Fehler zerstoeren die Seite nicht. */
async function loadCheck(purchaseOrderId: string): Promise<PurchaseOrderCheck | null> {
  try {
    return await checkPurchaseOrderAllowed({ purchaseOrderId, automatic: true });
  } catch (error) {
    unstable_rethrow(error);
    console.error("[admin] Control-Pruefung nicht verfuegbar:", error);
    return null;
  }
}

export const metadata: Metadata = { title: "Lieferantenbestellung" };
export const dynamic = "force-dynamic";

/** Nur http(s)-Adressen werden als Link ausgegeben (Tracking-URLs stammen teils aus Lieferantendateien). */
function safeHttpUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export default async function PurchaseOrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await pagePermission("suppliers.read");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const po = await getPurchaseOrder(id);
  if (!po) notFound();
  const lang: AdminLang = await getAdminLocale();
  const tControl = await getAdminTranslations("control");
  const tCommon = await getAdminTranslations("common");
  const check = po.status === "pending" || po.status === "failed" ? await loadCheck(po.id) : null;
  const controlEvents = (await listControlEvents({ entity: "purchase_order", entityId: po.id, pageSize: 10 })).items;

  const unsent = po.status === "pending" || po.status === "failed";
  const awaitingShipment = po.status === "sent" || po.status === "confirmed";
  const cancellable = unsent || awaitingShipment;
  const canRecordShipment = po.status !== "cancelled";
  const canSend = unsent && (po.channel === "api" || po.channel === "email");
  const itemsTotal = po.items.reduce((sum, item) => sum + item.quantity * item.unitCostCents, 0);
  const address = po.shippingAddress;
  const cancelReason = po.status === "cancelled" ? purchaseOrderCancelReasonLabel(po.cancelReason) : null;
  const fields = { id: po.id };
  const carrierOptions = [...listSupportedCarriers().map((carrier) => ({ value: carrier.label, label: carrier.label })), { value: OTHER_CARRIER, label: "Anderer Paketdienst" }];

  return (
    <>
      <AdminPageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            <span className="font-mono">{po.number}</span>
            <StatusBadge kind="purchaseOrder" status={po.status} />
          </span>
        }
        description={
          <>
            Bestellung bei{" "}
            <Link href={`${ADMIN_ROUTES.suppliers}/${po.supplierId}`} className="font-medium text-accent underline underline-offset-4">
              {po.supplierName}
            </Link>{" "}
            für die Kundenbestellung{" "}
            <Link href={`${ADMIN_ROUTES.orders}/${po.orderId}`} className="font-mono font-medium text-accent underline underline-offset-4">
              {po.orderNumber}
            </Link>
          </>
        }
        breadcrumbs={[{ label: "Lieferantenbestellungen", href: ADMIN_ROUTES.purchaseOrders }, { label: po.number }]}
        actions={
          <a href={`${ADMIN_ROUTES.purchaseOrders}/${po.id}/csv`} download className={buttonVariants({ variant: "outline", size: "sm" })}>
            <Download aria-hidden="true" className="size-4" />
            CSV herunterladen
          </a>
        }
      />

      {po.status === "failed" ? (
        <Alert tone="danger" className="mb-6" title="Die Übermittlung an den Lieferanten ist fehlgeschlagen">
          {po.lastError ? <CodeText className="text-danger">{po.lastError}</CodeText> : <p>Es liegt keine Fehlermeldung vor.</p>}
          <p className="mt-2">Beheben Sie die Ursache und übermitteln Sie erneut – oder bestellen Sie von Hand und markieren Sie die Bestellung als manuell bestellt.</p>
        </Alert>
      ) : null}
      {po.status === "cancelled" ? (
        <Alert tone="info" className="mb-6" title="Diese Lieferantenbestellung ist storniert">
          {cancelReason ? (
            <p>
              <span className="font-medium">Grund:</span> {cancelReason}
            </p>
          ) : (
            <p>Es wurde kein Grund angegeben.</p>
          )}
        </Alert>
      ) : null}
      {po.status === "pending" && po.channel === "manual" ? (
        <Alert tone="warning" className="mb-6" title="Manuelle Bestellung erforderlich">
          Für diesen Lieferanten ist weder eine Bestell-E-Mail noch ein Bestell-Adapter hinterlegt. Bestellen Sie die Positionen von Hand (die CSV-Datei
          enthält alle Angaben) und markieren Sie die Bestellung danach als manuell bestellt.
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          {check !== null || controlEvents.length > 0 ? (
            <AdminIntlProvider namespaces={["control"]}>
              <PurchaseOrderControlSection
                po={{ id: po.id, number: po.number, supplierName: po.supplierName, status: po.status, channel: po.channel }}
                check={check}
                events={controlEvents}
                lang={lang}
                t={tControl}
                unknown={tCommon("status.unknown")}
                canApprove={can(user.role, "purchase_orders.send")}
                approveAction={sendPurchaseOrderAction}
              />
            </AdminIntlProvider>
          ) : null}
          <Section id="items" title="Positionen">
            {po.items.length === 0 ? (
              <EmptyState title="Keine Positionen" description="Diese Lieferantenbestellung enthält keine Positionen und kann nicht übermittelt werden." />
            ) : (
              <Table label="Positionen der Lieferantenbestellung">
                <TableHeader>
                  <TableRow>
                    <TableHead>Artikelnr. Lieferant</TableHead>
                    <TableHead>Bezeichnung</TableHead>
                    <TableHead align="right">Menge</TableHead>
                    <TableHead align="right">Einkaufspreis</TableHead>
                    <TableHead align="right">Summe</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {po.items.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="font-mono text-xs">{item.supplierSku}</TableCell>
                      <TableCell>{item.name}</TableCell>
                      <TableCell align="right" className="tabular-nums">{formatNumber(item.quantity)}</TableCell>
                      <TableCell align="right" className="whitespace-nowrap tabular-nums">{formatMoney(item.unitCostCents, "de")}</TableCell>
                      <TableCell align="right" className="whitespace-nowrap tabular-nums">{formatMoney(item.quantity * item.unitCostCents, "de")}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableHead scope="row" colSpan={4} align="right" className="normal-case">Warenkosten</TableHead>
                    <TableCell align="right" className="whitespace-nowrap tabular-nums">{formatMoney(po.costCents, "de")}</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableHead scope="row" colSpan={4} align="right" className="normal-case">Versandkosten des Lieferanten</TableHead>
                    <TableCell align="right" className="whitespace-nowrap tabular-nums">{formatMoney(po.shippingCostCents, "de")}</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableHead scope="row" colSpan={4} align="right" className="text-foreground normal-case">Einkaufskosten gesamt</TableHead>
                    <TableCell align="right" className="font-semibold whitespace-nowrap tabular-nums">{formatMoney(po.costCents + po.shippingCostCents, "de")}</TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
            )}
            {po.items.length > 0 && itemsTotal !== po.costCents ? (
              <p className="mt-3 text-sm text-warning">
                Die Summe der Positionen ({formatMoney(itemsTotal, "de")}) weicht von den gespeicherten Warenkosten ab.
              </p>
            ) : null}
          </Section>

          <Section id="shipments" title="Sendungen" description="Mit der ersten Sendung wird die Kundenbestellung auf „Versendet“ gesetzt und die Versandbestätigung an den Kunden verschickt.">
            {po.shipments.length === 0 ? (
              <p className="text-sm text-muted-foreground">Noch keine Sendung erfasst.</p>
            ) : (
              <Table label="Sendungen">
                <TableHeader>
                  <TableRow>
                    <TableHead>Paketdienst</TableHead>
                    <TableHead>Sendungsnummer</TableHead>
                    <TableHead>Verfolgung</TableHead>
                    <TableHead>Versendet</TableHead>
                    <TableHead>Zugestellt</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {po.shipments.map((shipment) => {
                    const url = safeHttpUrl(shipment.trackingUrl);
                    return (
                      <TableRow key={shipment.id}>
                        <TableCell>{carrierLabel(shipment.carrier) ?? "–"}</TableCell>
                        <TableCell className="font-mono text-xs">{shipment.trackingNumber ?? "–"}</TableCell>
                        <TableCell>
                          {url ? (
                            <a href={url} target="_blank" rel="noopener noreferrer" className="font-medium text-accent underline underline-offset-4">
                              Sendung verfolgen<span className="sr-only"> (öffnet in neuem Tab)</span>
                            </a>
                          ) : (
                            "–"
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">{formatDate(shipment.shippedAt)}</TableCell>
                        <TableCell className="whitespace-nowrap">{formatDate(shipment.deliveredAt)}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}

            {canRecordShipment ? (
              <div className="mt-6 border-t border-border pt-6">
                <h3 className="mb-4 text-sm font-semibold text-foreground">Sendung erfassen</h3>
                <ConfigForm
                  action={recordShipmentAction}
                  hidden={fields}
                  submitLabel="Sendung erfassen"
                  success="Sendung erfasst."
                  resetOnSuccess
                  fields={[
                    { kind: "select", name: "carrier", label: "Paketdienst", options: carrierOptions, placeholder: "– ohne Angabe –", half: true },
                    { kind: "text", name: "carrierOther", label: "Anderer Paketdienst", hint: "Nur ausfüllen, wenn „Anderer Paketdienst“ gewählt ist.", maxLength: 100, half: true },
                    { kind: "text", name: "trackingNumber", label: "Sendungsnummer", maxLength: 100, half: true },
                    { kind: "date", name: "shippedAt", label: "Versanddatum", hint: "Leer = heute.", half: true },
                    {
                      kind: "url",
                      name: "trackingUrl",
                      label: "Tracking-URL",
                      hint: "Optional. Für die Paketdienste der Liste wird die Adresse aus der Sendungsnummer gebildet.",
                      placeholder: "https://",
                      maxLength: 2000,
                    },
                  ]}
                />
                {unsent ? (
                  <p className="mt-3 text-sm text-muted-foreground">
                    Die Bestellung ist noch nicht als übermittelt markiert. Mit der Sendung wird sie als manuell bestellt verbucht (Einkaufskosten im Journal).
                  </p>
                ) : null}
              </div>
            ) : null}
          </Section>
        </div>

        <div className="flex flex-col gap-6">
          <Section id="details" title="Details">
            <DataList
              items={[
                { label: "Status", value: <StatusBadge kind="purchaseOrder" status={po.status} /> },
                { label: "Übermittlungsweg", value: po.channel ? ORDER_CHANNEL_LABELS[po.channel] : "–" },
                { label: "Übermittelt", value: po.sentAt ? `${formatDateTime(po.sentAt)} (${sentViaLabel(po.sentVia)})` : "Noch nicht" },
                { label: "Auftragsnr. Lieferant", value: po.supplierReference ? <span className="font-mono text-xs">{po.supplierReference}</span> : "–" },
                ...(po.status === "cancelled" ? [{ label: "Stornogrund", value: cancelReason ?? "Kein Grund angegeben" }] : []),
                { label: "Angelegt", value: formatDateTime(po.createdAt) },
                { label: "Zuletzt geändert", value: formatDateTime(po.updatedAt) },
              ]}
            />
          </Section>

          <Section id="address" title="Lieferadresse" description="Der Lieferant versendet direkt an den Kunden.">
            <address className="text-sm leading-relaxed text-foreground not-italic">
              {address.name}
              {address.company ? (
                <>
                  <br />
                  {address.company}
                </>
              ) : null}
              <br />
              {address.line1}
              {address.line2 ? (
                <>
                  <br />
                  {address.line2}
                </>
              ) : null}
              <br />
              {address.postalCode} {address.city}
              {address.province ? ` (${address.province})` : ""}
              <br />
              {countryName(address.country, "de")}
              {address.phone ? (
                <>
                  <br />
                  <span className="text-muted-foreground">Tel. {address.phone}</span>
                </>
              ) : null}
            </address>
          </Section>

          {unsent || awaitingShipment ? (
            <Section id="actions" title="Aktionen">
              <div className="flex flex-col gap-6">
                {unsent ? (
                  <div className="flex flex-col gap-2">
                    <h3 className="text-sm font-semibold text-foreground">An den Lieferanten übermitteln</h3>
                    {canSend ? (
                      <p className="text-sm text-muted-foreground">
                        Per {po.channel === "api" ? "API-Adapter" : "E-Mail mit CSV-Anhang"}: Freigabe und Übermittlung erfolgen im Abschnitt „{tControl("check.title")}“.
                      </p>
                    ) : (
                      <p className="text-sm text-muted-foreground">Für diesen Lieferanten ist kein automatischer Bestellweg eingerichtet.</p>
                    )}
                  </div>
                ) : null}

                <div className="flex flex-col gap-3 border-t border-border pt-6 first:border-t-0 first:pt-0">
                  <h3 className="text-sm font-semibold text-foreground">{unsent ? "Als manuell bestellt markieren" : "Auftragsnummer des Lieferanten nachtragen"}</h3>
                  <ConfigForm
                    action={markSentManuallyAction}
                    hidden={fields}
                    submitLabel={unsent ? "Als bestellt markieren" : "Auftragsnummer speichern"}
                    submitVariant="secondary"
                    success={unsent ? "Als manuell bestellt markiert." : "Auftragsnummer gespeichert."}
                    fields={[
                      {
                        kind: "text",
                        name: "supplierReference",
                        label: "Auftragsnummer des Lieferanten",
                        hint: unsent ? "Optional. Die Einkaufskosten werden mit dem Markieren verbucht." : undefined,
                        required: !unsent,
                        defaultValue: po.supplierReference ?? "",
                        maxLength: 200,
                      },
                    ]}
                  />
                </div>

                {po.status === "sent" ? (
                  <div className="flex flex-col gap-2 border-t border-border pt-6">
                    <h3 className="text-sm font-semibold text-foreground">Auftragsbestätigung</h3>
                    <p className="text-sm text-muted-foreground">Hat der Lieferant die Bestellung bestätigt, können Sie das hier festhalten.</p>
                    <ActionButton action={confirmPurchaseOrderAction} fields={{ ...fields, supplierReference: "" }} variant="secondary" size="md" success="Als bestätigt markiert.">
                      Als bestätigt markieren
                    </ActionButton>
                  </div>
                ) : null}

                {cancellable ? (
                  <div className="flex flex-col gap-3 border-t border-border pt-6">
                    <h3 className="text-sm font-semibold text-foreground">Stornieren</h3>
                    <ConfigForm
                      action={cancelPurchaseOrderAction}
                      hidden={fields}
                      submitLabel="Bestellung stornieren"
                      submitVariant="danger"
                      success="Die Lieferantenbestellung wurde storniert."
                      confirm={{
                        title: `Bestellung ${po.number} stornieren?`,
                        description: awaitingShipment
                          ? "Die Bestellung wurde bereits übermittelt. Die Stornierung im Shop gleicht die verbuchten Einkaufskosten aus – beim Lieferanten müssen Sie selbst stornieren. Das lässt sich nicht rückgängig machen."
                          : "Die Bestellung wird nicht mehr an den Lieferanten übermittelt. Das lässt sich nicht rückgängig machen.",
                        confirmLabel: "Stornieren",
                      }}
                      fields={[{ kind: "textarea", name: "reason", label: "Grund", hint: "Optional, erscheint in der Bestellung und im Audit-Log.", maxLength: 500, rows: 2 }]}
                    />
                  </div>
                ) : null}
              </div>
            </Section>
          ) : null}
        </div>
      </div>
    </>
  );
}
