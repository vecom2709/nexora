import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CreditCard, Download, ExternalLink, FileText, LifeBuoy, MessageSquareWarning, RotateCcw, Star, Truck } from "lucide-react";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { requireAccountUser } from "@/components/shop/account/guard";
import { localePath } from "@/components/shop/account/next-path";
import { OrderStatus } from "@/components/shop/account/order-parts";
import { accountTotalLabelKey, accountVatLines } from "@/components/shop/account/order-totals";
import { AccountPageHeader, AccountSection, AddressBlock, safeExternalUrl } from "@/components/shop/account/parts";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { findOwnOrder } from "@/components/shop/account/server";
import { TaxNotes } from "@/components/shop/checkout/tax-notes";
import { taxNoteKind } from "@/components/shop/checkout/totals";
import { PAYMENT_TONES, ReturnStatusBadge } from "@/components/shop/service/parts";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DataList, type DataListItem } from "@/components/ui/data-display";
import { Breadcrumbs } from "@/components/ui/navigation";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Link } from "@/i18n/navigation";
import { isLocale } from "@/lib/countries";
import { formatMoney, formatRate } from "@/lib/money";
import { getOrderServiceInfoForUser, listReturnRequestsForOrder } from "@/server/service";

type PageProps = { params: Promise<{ locale: string; id: string }> };

const DOCUMENT_TYPES = ["invoice", "receipt", "credit_note"] as const;
type DocumentType = (typeof DOCUMENT_TYPES)[number];

function isDocumentType(value: string): value is DocumentType {
  return (DOCUMENT_TYPES as readonly string[]).includes(value);
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "account" });
  // Bewusst ohne Bestellnummer: der Titel wird vor der Besitzpruefung der Seite erzeugt.
  return { title: t("orders.detailMetaTitle") };
}

/** Bestelldetail: Artikel, Summen, Sendungen, Belege und Adressen. Nur fuer das Konto, dem die Bestellung gehoert. */
export default async function AccountOrderPage({ params }: PageProps) {
  const { locale, id } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);
  const user = await requireAccountUser(locale, ACCOUNT_ROUTES.order(id));

  const order = await findOwnOrder(user.id, id);
  if (!order) notFound();

  const [t, tc, format, service, returns] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    getTranslations({ locale, namespace: "common" }),
    getFormatter({ locale }),
    getOrderServiceInfoForUser(user.id, order.id),
    listReturnRequestsForOrder(order.id),
  ]);
  const paidLike = ["paid", "processing", "shipped", "delivered", "partially_refunded"].includes(order.status);
  const deliveredLike = ["delivered", "partially_refunded", "refunded"].includes(order.status);
  /** Zustelldatum einer Sendung aus den Sendungsdaten (Zuordnung ueber Versandzeitpunkt und Sendungsnummer). */
  const deliveredAtOf = (shipment: { trackingNumber: string | null; shippedAt: Date }): Date | null =>
    service?.shipments.find((s) => s.shippedAt.getTime() === shipment.shippedAt.getTime() && s.trackingNumber === shipment.trackingNumber)?.deliveredAt ?? null;
  const money = (cents: number) => formatMoney(cents, locale);
  // Ohne Steuerausweis (regime forfettario) und bei Reverse Charge gibt es keine MwSt.-Zeile, sondern den Steuerhinweis.
  const noteKind = taxNoteKind(order.taxTreatment);

  const totals: DataListItem[] = [
    { key: "items", label: t("orders.totals.itemsNet"), value: money(order.itemsNetCents) },
    { key: "shipping", label: t("orders.totals.shippingNet"), value: money(order.shippingNetCents) },
  ];
  if (order.discountNetCents > 0) totals.push({ key: "discount", label: t("orders.totals.discount"), value: money(-order.discountNetCents) });
  for (const line of accountVatLines(order)) {
    totals.push(
      line.rateBp === null
        ? { key: "vat", label: t("orders.totals.vatPlain"), value: money(line.vatCents) }
        : { key: `vat-${line.rateBp}`, label: t("orders.totals.vat", { rate: formatRate(line.rateBp, locale) }), value: money(line.vatCents) },
    );
  }
  totals.push({
    key: "total",
    label: <span className="text-base font-semibold text-foreground">{t(accountTotalLabelKey(noteKind))}</span>,
    value: <span className="text-base font-semibold tabular-nums">{money(order.totalCents)}</span>,
  });
  if (order.refundedCents > 0) totals.push({ key: "refunded", label: t("orders.totals.refunded"), value: money(-order.refundedCents) });

  const sameAddress = JSON.stringify(order.billingAddress) === JSON.stringify(order.shippingAddress);

  return (
    <>
      <Breadcrumbs
        label={tc("a11y.breadcrumb")}
        linkComponent={Link}
        items={[{ label: t("orders.title"), href: ACCOUNT_ROUTES.orders }, { label: order.number }]}
      />

      <AccountPageHeader
        title={t("orders.number", { number: order.number })}
        description={
          <>
            {t("orders.placedOn", { date: format.dateTime(order.createdAt, { dateStyle: "long", timeStyle: "short" }) })}
            {order.paidAt ? <> · {t("orders.paidOn", { date: format.dateTime(order.paidAt, { dateStyle: "long" }) })}</> : null}
          </>
        }
        actions={<OrderStatus status={order.status} locale={locale} />}
      />

      <AccountSection id="order-items" title={t("orders.items")}>
        <Table label={t("orders.items")}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("orders.columns.item")}</TableHead>
              <TableHead align="right">{t("orders.columns.quantity")}</TableHead>
              <TableHead align="right">{t("orders.columns.unitPrice")}</TableHead>
              <TableHead align="right">{t("orders.columns.total")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {order.items.map((item) => (
              <TableRow key={item.id}>
                <TableCell>
                  <span className="block font-medium">{item.name}</span>
                  <span className="block text-muted-foreground">
                    {[item.variantTitle, t("orders.sku", { sku: item.sku })].filter((part) => part && part.trim() !== "").join(" · ")}
                  </span>
                </TableCell>
                <TableCell align="right" className="tabular-nums">
                  {item.quantity}
                </TableCell>
                <TableCell align="right" className="tabular-nums whitespace-nowrap">
                  {money(item.unitGrossCents)}
                </TableCell>
                <TableCell align="right" className="font-medium tabular-nums whitespace-nowrap">
                  {money(item.grossCents)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Card className="sm:ml-auto sm:w-full sm:max-w-sm">
          <CardContent className="py-3">
            <DataList items={totals} />
            {/* Bei ausgewiesener Steuer stehen die MwSt.-Zeilen bereits oben; TaxNotes wuerde sie doppelt zeigen. */}
            {noteKind !== "vat" ? <TaxNotes treatment={order.taxTreatment} breakdown={order.taxBreakdown} locale={locale} className="mt-3" /> : null}
          </CardContent>
        </Card>
      </AccountSection>

      <AccountSection id="order-payment" title={t("orders.payment.title")}>
        <Card>
          <CardContent className="flex flex-col gap-4 p-5">
            {service?.payment ? (
              <DataList
                items={[
                  {
                    key: "status",
                    label: t("orders.payment.status"),
                    value: (
                      <Badge tone={PAYMENT_TONES[service.payment.status] ?? "neutral"} dot>
                        {t(`orders.payment.statuses.${service.payment.status}`)}
                      </Badge>
                    ),
                  },
                  { key: "method", label: t("orders.payment.method"), value: service.payment.method ?? t("orders.payment.methodUnknown") },
                  { key: "amount", label: t("orders.payment.amount"), value: money(service.payment.amountCents) },
                ]}
              />
            ) : (
              <p className="flex items-start gap-3 text-sm text-muted-foreground">
                <CreditCard aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
                {t("orders.payment.none")}
              </p>
            )}
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-foreground">{t("orders.payment.refundsTitle")}</h3>
              {service && service.refunds.length > 0 ? (
                <ul className="flex flex-col gap-1 text-sm">
                  {service.refunds.map((refund) => (
                    <li key={refund.id} className="flex flex-wrap items-center gap-2">
                      <span className="tabular-nums">{money(refund.amountCents)}</span>
                      <Badge tone={refund.status === "succeeded" ? "success" : refund.status === "failed" ? "danger" : "warning"}>
                        {t(`orders.payment.refundStatuses.${refund.status}`)}
                      </Badge>
                      <span className="text-muted-foreground">{format.dateTime(refund.createdAt, { dateStyle: "medium" })}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">{t("orders.payment.refundsEmpty")}</p>
              )}
              <p className="text-xs text-muted-foreground">{t("orders.payment.refundHint")}</p>
            </div>
          </CardContent>
        </Card>
      </AccountSection>

      <AccountSection id="order-shipments" title={t("orders.shipments.title")}>
        {order.shipments.length === 0 ? (
          <p className="flex items-start gap-3 rounded-xl border border-dashed border-border p-5 text-sm text-muted-foreground">
            <Truck aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
            {t("orders.shipments.empty")}
          </p>
        ) : (
          <ul className="flex flex-col gap-4">
            {order.shipments.map((shipment, index) => {
              const trackingUrl = safeExternalUrl(shipment.trackingUrl);
              return (
                <li key={`${shipment.trackingNumber ?? "shipment"}-${index}`}>
                  <Card>
                    <CardContent className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4 p-5">
                      <div className="flex min-w-0 flex-col gap-1 text-sm">
                        <p className="font-semibold text-foreground">
                          {t("orders.shipments.shippedOn", { date: format.dateTime(shipment.shippedAt, { dateStyle: "long" }) })}
                        </p>
                        <p>
                          {deliveredAtOf(shipment) ? (
                            <Badge tone="success" dot>
                              {t("orders.shipments.deliveredOn", { date: format.dateTime(deliveredAtOf(shipment) ?? shipment.shippedAt, { dateStyle: "long" }) })}
                            </Badge>
                          ) : (
                            <Badge tone="info" dot>
                              {t("orders.shipments.inTransit")}
                            </Badge>
                          )}
                        </p>
                        {shipment.carrier ? <p className="text-muted-foreground">{t("orders.shipments.carrier", { carrier: shipment.carrier })}</p> : null}
                        {shipment.trackingNumber ? (
                          <p className="break-all text-muted-foreground">
                            {t("orders.shipments.tracking")}: <span className="font-medium text-foreground tabular-nums">{shipment.trackingNumber}</span>
                          </p>
                        ) : null}
                      </div>
                      {trackingUrl ? (
                        <a href={trackingUrl} target="_blank" rel="noopener noreferrer nofollow" className={buttonVariants({ variant: "outline", size: "sm" })}>
                          {t("orders.shipments.track")}
                          <ExternalLink aria-hidden="true" className="size-4" />
                          <span className="sr-only">({tc("a11y.newWindow")})</span>
                        </a>
                      ) : null}
                    </CardContent>
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
      </AccountSection>

      <AccountSection id="order-service" title={t("orders.service.title")} description={t("orders.service.description")}>
        <div className="flex flex-wrap gap-3">
          {paidLike ? (
            <Link href={ACCOUNT_ROUTES.returnNew(order.id)} className={buttonVariants({ variant: "outline", size: "sm" })}>
              <RotateCcw aria-hidden="true" className="size-4" />
              {t("orders.service.requestReturn")}
            </Link>
          ) : null}
          {paidLike ? (
            <Link href={ACCOUNT_ROUTES.supportNew({ orderId: order.id, type: "complaint" })} className={buttonVariants({ variant: "outline", size: "sm" })}>
              <MessageSquareWarning aria-hidden="true" className="size-4" />
              {t("orders.service.reportComplaint")}
            </Link>
          ) : null}
          <Link href={ACCOUNT_ROUTES.supportNew({ orderId: order.id })} className={buttonVariants({ variant: "outline", size: "sm" })}>
            <LifeBuoy aria-hidden="true" className="size-4" />
            {t("orders.service.askQuestion")}
          </Link>
          {deliveredLike ? (
            <Link href={ACCOUNT_ROUTES.reviews} className={buttonVariants({ variant: "ghost", size: "sm" })}>
              <Star aria-hidden="true" className="size-4" />
              {t("orders.service.writeReview")}
            </Link>
          ) : null}
        </div>
        {returns.length > 0 ? (
          <div className="flex flex-col gap-3">
            <h3 className="text-sm font-semibold text-foreground">{t("orders.service.returnsTitle")}</h3>
            <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
              {returns.map((request) => (
                <li key={request.id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
                  <span className="flex flex-col">
                    <span className="font-medium text-foreground">
                      {t("returns.number", { number: request.number })} · {t(`returns.kinds.${request.kind}`)}
                    </span>
                    <span className="text-muted-foreground">{request.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")}</span>
                  </span>
                  <ReturnStatusBadge status={request.status} locale={locale} />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </AccountSection>

      <AccountSection id="order-documents" title={t("orders.documents.title")}>
        {order.invoices.length === 0 ? (
          <p className="flex items-start gap-3 rounded-xl border border-dashed border-border p-5 text-sm text-muted-foreground">
            <FileText aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
            {t("orders.documents.empty")}
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
            {order.invoices.map((invoice) => {
              const typeLabel = isDocumentType(invoice.type) ? t(`orders.documents.types.${invoice.type}`) : t("orders.documents.types.other");
              return (
                <li key={invoice.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-4 sm:px-5">
                  <div className="flex min-w-0 flex-col text-sm">
                    <span className="font-medium text-foreground">{typeLabel}</span>
                    <span className="text-muted-foreground tabular-nums">{invoice.fullNumber}</span>
                  </div>
                  {/* Route Handler mit Besitzpruefung; normaler Link, damit nichts vorab geladen wird. */}
                  <a
                    href={localePath(locale, ACCOUNT_ROUTES.invoice(order.id, invoice.id))}
                    download
                    className={buttonVariants({ variant: "outline", size: "sm" })}
                    aria-label={t("orders.documents.downloadLabel", { type: typeLabel, number: invoice.fullNumber })}
                  >
                    <Download aria-hidden="true" className="size-4" />
                    {t("orders.documents.download")}
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </AccountSection>

      <AccountSection id="order-addresses" title={t("orders.addresses.title")}>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <Card>
            <CardContent className="flex flex-col gap-3 p-5">
              <h3 className="text-sm font-semibold text-foreground">{sameAddress ? t("orders.addresses.both") : t("orders.addresses.shipping")}</h3>
              <AddressBlock address={order.shippingAddress} locale={locale} />
              {order.shippingMethodName ? (
                <p className="text-sm text-muted-foreground">{t("orders.addresses.method", { method: order.shippingMethodName })}</p>
              ) : null}
            </CardContent>
          </Card>
          {sameAddress ? null : (
            <Card>
              <CardContent className="flex flex-col gap-3 p-5">
                <h3 className="text-sm font-semibold text-foreground">{t("orders.addresses.billing")}</h3>
                <AddressBlock address={order.billingAddress} locale={locale} />
              </CardContent>
            </Card>
          )}
        </div>
        <p className="text-sm text-muted-foreground">{t("orders.addresses.contact", { email: order.email })}</p>
      </AccountSection>
    </>
  );
}
