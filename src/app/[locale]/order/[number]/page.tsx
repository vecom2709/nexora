import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Download, ExternalLink, Undo2 } from "lucide-react";
import { AssistantOrderContext } from "@/components/shop/assistant/order-context";
import { ClearCartEffect } from "@/components/shop/checkout/clear-cart-effect";
import { OrderProgress } from "@/components/shop/checkout/order-progress";
import { PaymentPending } from "@/components/shop/checkout/payment-pending";
import { ResumePaymentButton } from "@/components/shop/checkout/resume-payment-button";
import { loadOrderForViewer } from "@/components/shop/checkout/server";
import { TaxNotes } from "@/components/shop/checkout/tax-notes";
import { completedProgressSteps, orderTotals, safeExternalUrl, taxNoteKind } from "@/components/shop/checkout/totals";
import { Alert } from "@/components/ui/alert";
import { StatusBadge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Container } from "@/components/ui/layout";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { countryName } from "@/lib/countries";
import { formatMoney } from "@/lib/money";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { shopOrderStatusKey } from "@/lib/ui/status";
import type { OrderView } from "@/server/contracts";
import { isStripeConfigured } from "@/server/payments";
import { returnRequestHref } from "../return-link";

type PageProps = {
  params: Promise<{ locale: string; number: string }>;
  searchParams: Promise<{ token?: string | string[]; paid?: string | string[] }>;
};

/** Liest Sitzung und Zugriffstoken: immer dynamisch, nie zwischengespeichert. */
export const dynamic = "force-dynamic";

const first = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value);

/** Zugriffstoken aus der Adresse; nur plausible Laengen werden ueberhaupt geprueft. */
function tokenFrom(value: string | string[] | undefined): string | null {
  const token = first(value);
  return token && token.length >= 16 && token.length <= 256 ? token : null;
}

function decodeNumber(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "order" });
  return {
    // Bewusst ohne Bestellnummer: der Titel landet im Browserverlauf.
    title: t("metaTitle"),
    robots: { index: false, follow: false },
    // Das Zugriffstoken steht in der Adresse - es darf nie als Referrer an andere Seiten gelangen.
    referrer: "no-referrer",
  };
}

type Address = OrderView["shippingAddress"];

function AddressBlock({ address, locale }: { address: Address; locale: string }) {
  const cityLine = [address.postalCode, address.city, address.province ? `(${address.province})` : null].filter(Boolean).join(" ");
  return (
    <address className="flex flex-col gap-0.5 text-sm text-foreground not-italic">
      <span className="font-medium">{address.name}</span>
      {address.company ? <span>{address.company}</span> : null}
      <span>{address.line1}</span>
      {address.line2 ? <span>{address.line2}</span> : null}
      <span>{cityLine}</span>
      <span>{countryName(address.country, locale)}</span>
      {address.phone ? <span className="mt-1 text-muted-foreground">{address.phone}</span> : null}
    </address>
  );
}

function sameAddress(a: Address, b: Address): boolean {
  const norm = (value: string | null | undefined) => (value ?? "").trim();
  return (
    norm(a.name) === norm(b.name) &&
    norm(a.company) === norm(b.company) &&
    norm(a.line1) === norm(b.line1) &&
    norm(a.line2) === norm(b.line2) &&
    norm(a.postalCode) === norm(b.postalCode) &&
    norm(a.city) === norm(b.city) &&
    norm(a.province) === norm(b.province) &&
    norm(a.country) === norm(b.country) &&
    norm(a.phone) === norm(b.phone)
  );
}

const DOCUMENT_TYPES = ["invoice", "receipt", "credit_note"] as const;
type DocumentType = (typeof DOCUMENT_TYPES)[number];
const isDocumentType = (type: string): type is DocumentType => (DOCUMENT_TYPES as readonly string[]).includes(type);

const headingClass = "font-display text-2xl font-medium tracking-display text-foreground";
const textLinkClass = "rounded-xs text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover";

/**
 * Bestellseite fuer Gaeste (Zugriffstoken aus der Bestaetigung) und angemeldete Besitzer. Ohne gueltigen
 * Zugriff: 404, ohne Hinweis darauf, ob die Nummer existiert. Der Zahlungsstatus kommt ausschliesslich aus
 * der Datenbank (Stripe-Webhook) - der Parameter paid=1 steuert nur den Hinweis "Zahlung wird bestaetigt".
 */
export default async function OrderPage({ params, searchParams }: PageProps) {
  const [{ locale, number: rawNumber }, query] = await Promise.all([params, searchParams]);
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const token = tokenFrom(query.token);
  const access = await loadOrderForViewer(decodeNumber(rawNumber), token);
  if (!access) notFound();
  const { order } = access;
  // Nur ein Token weiterreichen, das fuer diese Bestellung tatsaechlich gilt.
  const validToken = access.via === "token" ? token : null;

  const [t, tCommon, format] = await Promise.all([
    getTranslations({ locale, namespace: "order" }),
    getTranslations({ locale, namespace: "common" }),
    getFormatter({ locale }),
  ]);

  const returnedFromPayment = first(query.paid) === "1";
  const awaitingPayment = order.status === "pending_payment";
  const paid = order.paidAt !== null;
  const totals = orderTotals(order);
  const progress = completedProgressSteps(order.status, order.shipments.length > 0);
  const statusKey = shopOrderStatusKey(order.status);
  const money = (cents: number) => formatMoney(cents, locale);
  const date = (value: Date) => format.dateTime(value, { dateStyle: "long" });
  const noteKind = taxNoteKind(order.taxTreatment);
  const oneAddress = sameAddress(order.shippingAddress, order.billingAddress);
  const returnHref = returnRequestHref(order, access.via === "owner" ? { via: "owner" } : { via: "token", token: validToken });
  const documentHref = (invoiceId: string) => {
    const path = `/${locale}/order/${encodeURIComponent(order.number)}/invoice/${encodeURIComponent(invoiceId)}`;
    return validToken ? `${path}?token=${encodeURIComponent(validToken)}` : path;
  };

  return (
    <Container className="py-section">
      {paid ? <ClearCartEffect number={order.number} token={validToken} /> : null}
      {/* Bestellbezug fuer den Chat-Assistenten: Token nur im Request-Body von POST /api/assistant, nie in Adressen. */}
      <AssistantOrderContext orderNumber={order.number} orderAccessToken={validToken} />

      <header className="flex flex-col gap-4">
        <p className="text-xs font-semibold tracking-eyebrow text-accent uppercase">{t("eyebrow")}</p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <h1 className="font-display text-4xl font-medium tracking-display break-words text-foreground sm:text-5xl">
            {t("title", { number: order.number })}
          </h1>
          <StatusBadge kind="order" status={order.status} label={statusKey ? tCommon(statusKey) : order.status} />
        </div>
        <p className="text-base text-muted-foreground">{t("placedOn", { date: date(order.createdAt) })}</p>
      </header>

      <div className="mt-8 flex flex-col gap-4 empty:hidden">
        {awaitingPayment && returnedFromPayment ? <PaymentPending /> : null}
        {awaitingPayment && !returnedFromPayment ? (
          <Alert tone="warning" title={t("unpaid.title")}>
            <div className="flex flex-col gap-3">
              <p>{t("unpaid.text")}</p>
              {validToken && isStripeConfigured() ? <ResumePaymentButton number={order.number} token={validToken} /> : null}
            </div>
          </Alert>
        ) : null}
        {paid && returnedFromPayment && progress !== null ? (
          <Alert tone="success" title={t("thanks.title")}>
            {t("thanks.text", { email: order.email })}
          </Alert>
        ) : null}
        {order.status === "cancelled" ? (
          <Alert tone="danger" title={t("cancelled.title")}>
            {paid ? t("cancelled.textPaid") : t("cancelled.text")}
          </Alert>
        ) : null}
        {order.status === "refunded" ? (
          <Alert tone="info" title={t("refunded.title")}>
            {t("refunded.text", { amount: money(order.refundedCents) })}
          </Alert>
        ) : null}
        {order.status === "partially_refunded" ? (
          <Alert tone="info" title={t("partiallyRefunded.title")}>
            {t("partiallyRefunded.text", { amount: money(order.refundedCents) })}
          </Alert>
        ) : null}
      </div>

      {progress !== null ? (
        <section aria-labelledby="order-progress-heading" className="mt-10 rounded-xl border border-border bg-surface p-6 shadow-xs">
          <h2 id="order-progress-heading" className="sr-only">
            {t("progress.label")}
          </h2>
          <OrderProgress completed={progress} />
        </section>
      ) : null}

      <div className="mt-10 grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="flex min-w-0 flex-col gap-10">
          <section aria-labelledby="order-items-heading">
            <h2 id="order-items-heading" className={headingClass}>
              {t("items.title")}
            </h2>
            <ul className="mt-4 divide-y divide-border border-y border-border">
              {order.items.map((item) => (
                <li key={item.id} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1 py-4">
                  <div className="flex min-w-0 flex-col gap-0.5 text-sm">
                    <p className="text-base font-medium text-foreground">{item.name}</p>
                    {item.variantTitle ? <p className="text-muted-foreground">{item.variantTitle}</p> : null}
                    <p className="text-muted-foreground tabular-nums">
                      {t("items.quantityTimesPrice", { quantity: item.quantity, price: money(item.unitGrossCents) })}
                    </p>
                    <p className="text-subtle">{t("items.sku", { sku: item.sku })}</p>
                  </div>
                  <p className="text-base font-medium text-foreground tabular-nums">{money(item.grossCents)}</p>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="order-shipments-heading">
            <h2 id="order-shipments-heading" className={headingClass}>
              {t("shipments.title")}
            </h2>
            {order.shipments.length === 0 ? (
              <p className="mt-4 rounded-lg border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
                {progress === null ? t("shipments.none") : t("shipments.empty")}
              </p>
            ) : (
              <ul className="mt-4 flex flex-col gap-3">
                {order.shipments.map((shipment, index) => {
                  const trackingUrl = safeExternalUrl(shipment.trackingUrl);
                  return (
                    <li
                      key={`${shipment.trackingNumber ?? "shipment"}-${index}`}
                      className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-lg border border-border bg-surface p-4"
                    >
                      <dl className="flex min-w-0 flex-col gap-1 text-sm">
                        <div className="flex flex-wrap gap-x-2">
                          <dt className="text-muted-foreground">{t("shipments.shippedOn")}</dt>
                          <dd className="font-medium text-foreground">{date(shipment.shippedAt)}</dd>
                        </div>
                        {shipment.carrier ? (
                          <div className="flex flex-wrap gap-x-2">
                            <dt className="text-muted-foreground">{t("shipments.carrier")}</dt>
                            <dd className="font-medium text-foreground">{shipment.carrier}</dd>
                          </div>
                        ) : null}
                        {shipment.trackingNumber ? (
                          <div className="flex flex-wrap gap-x-2">
                            <dt className="text-muted-foreground">{t("shipments.trackingNumber")}</dt>
                            <dd className="font-mono font-medium break-all text-foreground">{shipment.trackingNumber}</dd>
                          </div>
                        ) : null}
                      </dl>
                      {trackingUrl ? (
                        <a href={trackingUrl} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "outline", size: "sm" })}>
                          {t("shipments.track")}
                          <ExternalLink aria-hidden="true" className="size-4" />
                          <span className="sr-only"> ({tCommon("a11y.newWindow")})</span>
                        </a>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section aria-labelledby="order-addresses-heading">
            <h2 id="order-addresses-heading" className={headingClass}>
              {t("addresses.title")}
            </h2>
            <div className="mt-4 grid gap-6 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold text-foreground">
                  {oneAddress ? t("addresses.shippingAndBilling") : t("addresses.shipping")}
                </h3>
                <AddressBlock address={order.shippingAddress} locale={locale} />
              </div>
              {oneAddress ? null : (
                <div className="flex flex-col gap-2">
                  <h3 className="text-sm font-semibold text-foreground">{t("addresses.billing")}</h3>
                  <AddressBlock address={order.billingAddress} locale={locale} />
                </div>
              )}
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold text-foreground">{t("addresses.contact")}</h3>
                <p className="text-sm break-all text-foreground">{order.email}</p>
              </div>
            </div>
          </section>
        </div>

        <aside className="flex flex-col gap-6 lg:sticky lg:top-24 lg:self-start">
          <section aria-labelledby="order-totals-heading" className="flex flex-col gap-5 rounded-xl border border-border bg-surface p-6 shadow-xs">
            <h2 id="order-totals-heading" className={headingClass}>
              {t("totals.title")}
            </h2>
            <dl className="flex flex-col gap-2.5 text-sm">
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted-foreground">{totals.hasDiscount ? t("totals.itemsDiscounted") : t("totals.items")}</dt>
                <dd className="font-medium text-foreground tabular-nums">{money(totals.itemsCents)}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted-foreground">
                  {order.shippingMethodName ? t("totals.shippingWith", { method: order.shippingMethodName }) : t("totals.shipping")}
                </dt>
                <dd className="font-medium text-foreground tabular-nums">
                  {totals.shippingCents === 0 ? t("totals.free") : money(totals.shippingCents)}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 border-t border-border pt-4">
                <dt className="text-base font-semibold text-foreground">
                  {noteKind === "reverse_charge" ? t("totals.totalNet") : t("totals.total")}
                </dt>
                <dd className="text-2xl font-semibold text-foreground tabular-nums">{money(totals.totalCents)}</dd>
              </div>
              {totals.refundedCents > 0 ? (
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="text-muted-foreground">{t("totals.refunded")}</dt>
                  <dd className="font-medium text-foreground tabular-nums">{money(-totals.refundedCents)}</dd>
                </div>
              ) : null}
            </dl>
            {/* Bei Bestimmungslandbesteuerung (OSS) ist das Steuerland das Lieferland; TaxNotes zeigt es nur dann an. */}
            <TaxNotes treatment={order.taxTreatment} taxCountry={order.shippingAddress.country} breakdown={order.taxBreakdown} locale={locale} />
            <p className="text-sm text-muted-foreground">
              {order.paidAt ? t("totals.paidOn", { date: date(order.paidAt) }) : t("totals.notPaid")}
            </p>
          </section>

          <section aria-labelledby="order-documents-heading" className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-6 shadow-xs">
            <h2 id="order-documents-heading" className={headingClass}>
              {t("documents.title")}
            </h2>
            {order.invoices.length === 0 ? (
              <p className="text-sm text-muted-foreground">{paid && progress !== null ? t("documents.pending") : t("documents.empty")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {order.invoices.map((invoice) => {
                  const label = isDocumentType(invoice.type) ? t(`documents.types.${invoice.type}`) : t("documents.types.other");
                  return (
                    <li key={invoice.id}>
                      {/* Route Handler (PDF): bewusst ein normaler Link ohne Vorabladen. */}
                      <a
                        href={documentHref(invoice.id)}
                        download
                        className="flex items-center justify-between gap-4 rounded-md border border-border-strong px-4 py-3 text-sm text-foreground transition-colors duration-150 hover:bg-muted"
                      >
                        <span className="flex min-w-0 flex-col">
                          <span className="font-medium">
                            {label}
                            <span className="sr-only"> – {t("documents.download")}</span>
                          </span>
                          <span className="text-muted-foreground tabular-nums">{invoice.fullNumber}</span>
                        </span>
                        <Download aria-hidden="true" className="size-4 shrink-0 text-accent" />
                      </a>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <div className="flex flex-col gap-3" data-print-hidden>
            {returnHref ? (
              <Button asChild variant="outline" fullWidth>
                {/* Enthaelt bei Gaesten das Zugriffstoken: ohne Vorabladen; die Seite setzt referrer no-referrer. */}
                <Link href={returnHref} prefetch={false}>
                  <Undo2 aria-hidden="true" className="size-4" />
                  {t("requestReturn")}
                </Link>
              </Button>
            ) : null}
            <Button asChild variant="outline" fullWidth>
              <Link href={SHOP_ROUTES.home}>{t("continueShopping")}</Link>
            </Button>
            {access.via === "owner" ? (
              <Button asChild variant="ghost" fullWidth>
                <Link href={SHOP_ROUTES.account}>{t("toAccount")}</Link>
              </Button>
            ) : null}
            <p className="text-sm text-muted-foreground">
              {t.rich("help", {
                withdrawal: (chunks) => (
                  <Link href={SHOP_ROUTES.legal.withdrawal} className={textLinkClass}>
                    {chunks}
                  </Link>
                ),
                imprint: (chunks) => (
                  <Link href={SHOP_ROUTES.legal.imprint} className={textLinkClass}>
                    {chunks}
                  </Link>
                ),
              })}
            </p>
          </div>
        </aside>
      </div>
    </Container>
  );
}
