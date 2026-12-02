import { ChevronRight } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Price } from "@/components/ui/price";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/lib/countries";
import { shopOrderStatusKey } from "@/lib/ui/status";
import type { OrderView } from "@/server/contracts";
import { ACCOUNT_ROUTES } from "./routes";

/** Uebersetzter Bestellstatus mit Farbcode. */
export async function OrderStatus({ status, locale }: { status: string; locale: Locale }) {
  const tc = await getTranslations({ locale, namespace: "common" });
  const key = shopOrderStatusKey(status);
  return <StatusBadge kind="order" status={status} label={key ? tc(key) : status} />;
}

/** Zeile einer Bestellung in Listen: Nummer, Datum, Status, Artikel und Summe; die ganze Karte fuehrt zum Detail. */
const PAYMENT_TONES = { pending: "warning", succeeded: "success", failed: "danger", refunded: "neutral", partially_refunded: "info" } as const;
type PaymentStatus = keyof typeof PAYMENT_TONES;

export async function OrderSummaryCard({ order, locale, paymentStatus }: { order: OrderView; locale: Locale; paymentStatus?: string | null }) {
  const [t, format] = await Promise.all([getTranslations({ locale, namespace: "account" }), getFormatter({ locale })]);
  const pieces = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const first = order.items[0];
  const titleId = `order-${order.id}`;

  return (
    <Card interactive className="relative">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 p-5 pr-12">
        <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
          <p id={titleId} className="font-semibold text-foreground">
            <Link
              href={ACCOUNT_ROUTES.order(order.id)}
              className="rounded-xs after:absolute after:inset-0 after:rounded-xl after:content-['']"
            >
              {t("orders.number", { number: order.number })}
            </Link>
          </p>
          <p className="text-sm text-muted-foreground">
            <time dateTime={order.createdAt.toISOString()}>{format.dateTime(order.createdAt, { dateStyle: "long" })}</time>
            {" · "}
            {t("orders.itemCount", { count: pieces })}
          </p>
          {first ? (
            <p className="truncate text-sm text-muted-foreground">
              {order.items.length > 1 ? t("orders.firstItemAndMore", { name: first.name, count: order.items.length - 1 }) : first.name}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col items-start gap-1.5">
          <OrderStatus status={order.status} locale={locale} />
          {paymentStatus && paymentStatus in PAYMENT_TONES ? (
            <Badge tone={PAYMENT_TONES[paymentStatus as PaymentStatus]}>{t(`orders.payment.statuses.${paymentStatus as PaymentStatus}`)}</Badge>
          ) : null}
        </div>
        <Price cents={order.totalCents} locale={locale} className="basis-24 justify-end" />
      </div>
      <ChevronRight aria-hidden="true" className="pointer-events-none absolute top-1/2 right-4 size-5 -translate-y-1/2 text-subtle" />
    </Card>
  );
}
