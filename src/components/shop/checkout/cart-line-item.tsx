"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Trash2 } from "lucide-react";
import { removeCartItemAction, updateCartItemAction } from "@/app/[locale]/cart/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Price } from "@/components/ui/price";
import { QuantityStepper } from "@/components/ui/quantity-stepper";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/ui/cn";
import { formatMoney } from "@/lib/money";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { ProductThumb } from "./product-thumb";
import { useShopErrorMessage } from "./use-shop-error";

export type CartLineItemData = {
  variantId: string;
  productSlug: string;
  name: string;
  variantTitle: string;
  imageUrl: string | null;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
  available: boolean;
  /** null = keine Bestandsgrenze, 0 = nicht mehr verkaeuflich. */
  maxQuantity: number | null;
};

const UPDATE_DELAY_MS = 400;

export type CartLineItemProps = {
  line: CartLineItemData;
  /** Hoechstmenge je Position (MAX_CART_QUANTITY aus dem Checkout-Modul); gilt, wenn der Bestand keine engere Grenze setzt. */
  cartLimit: number;
};

/** Eine Position im Warenkorb: Bild, Name, Mengenwahl, Entfernen, Summe. Aenderungen laufen ueber Server Actions. */
export function CartLineItem({ line, cartLimit }: CartLineItemProps) {
  const t = useTranslations("cart");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const translateError = useShopErrorMessage();

  const [quantity, setQuantity] = useState(line.quantity);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const timer = useRef<number | null>(null);

  // Nach dem Neuladen der Seite gilt wieder der Stand des Servers.
  // Solange eine eigene Aenderung unterwegs ist, bleibt die Eingabe des Kunden stehen.
  const [unsent, setUnsent] = useState<number | null>(null);
  const [syncedQuantity, setSyncedQuantity] = useState(line.quantity);
  if (line.quantity !== syncedQuantity && unsent === null) {
    setSyncedQuantity(line.quantity);
    setQuantity(line.quantity);
  }

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const sendQuantity = (next: number) => {
    startTransition(async () => {
      const result = await updateCartItemAction({ variantId: line.variantId, quantity: next });
      setUnsent((current) => (current === next ? null : current));
      if (result.ok) {
        setError(null);
      } else {
        setError(translateError(result.code));
        setQuantity(line.quantity);
      }
    });
  };

  const changeQuantity = (next: number) => {
    setQuantity(next);
    setUnsent(next);
    setError(null);
    // Mehrere schnelle Klicks zu einer Anfrage zusammenfassen.
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      sendQuantity(next);
    }, UPDATE_DELAY_MS);
  };

  const remove = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    startTransition(async () => {
      const result = await removeCartItemAction({ variantId: line.variantId });
      if (!result.ok) setError(translateError(result.code));
    });
  };

  const soldOut = line.maxQuantity === 0;
  // Nachbestellbare Artikel haben keine Bestandsgrenze - die Hoechstmenge des Warenkorbs gilt trotzdem,
  // sonst liesse das Feld Mengen zu, die der Server mit einer unverstaendlichen Meldung ablehnt.
  const maxQuantity = line.maxQuantity === null ? cartLimit : Math.min(line.maxQuantity, cartLimit);
  // Bestand ist gesunken: die gewuenschte Menge gibt es nicht mehr, eine kleinere schon.
  const reducible = !line.available && typeof line.maxQuantity === "number" && line.maxQuantity > 0;
  const statusId = `cart-line-${line.variantId}-status`;

  return (
    <li
      aria-busy={pending ? true : undefined}
      className={cn("flex gap-4 py-6 transition-opacity duration-150 sm:gap-6", pending && "opacity-70")}
    >
      <Link href={SHOP_ROUTES.product(line.productSlug)} tabIndex={-1} aria-hidden="true" className="shrink-0">
        <ProductThumb src={line.imageUrl} className={line.available ? undefined : "opacity-60"} />
      </Link>

      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1">
          <div className="min-w-0">
            <h3 className="text-base font-medium text-foreground">
              <Link href={SHOP_ROUTES.product(line.productSlug)} className="rounded-xs hover:text-accent">
                {line.name}
              </Link>
            </h3>
            {line.variantTitle ? <p className="mt-0.5 text-sm text-muted-foreground">{line.variantTitle}</p> : null}
            <p className="mt-1 text-sm text-muted-foreground">
              {t("line.unitPrice", { price: formatMoney(line.unitPriceCents, locale) })}
            </p>
          </div>
          <div className="text-right">
            <span className="sr-only">{t("line.total")}: </span>
            <Price cents={line.lineTotalCents} locale={locale} className={line.available ? undefined : "line-through opacity-60"} />
          </div>
        </div>

        {!line.available ? (
          <div id={statusId} className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Badge tone="danger">{soldOut ? t("line.unavailable") : t("line.insufficientStock")}</Badge>
            <p className="text-sm text-muted-foreground">
              {soldOut ? t("line.unavailableHint") : t("line.insufficientStockHint", { count: line.maxQuantity ?? 0 })}
            </p>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          {soldOut ? null : (
            <QuantityStepper
              size="sm"
              value={quantity}
              min={1}
              max={maxQuantity}
              onValueChange={changeQuantity}
              aria-describedby={line.available ? undefined : statusId}
              labels={{
                quantity: t("line.quantityOf", { name: line.name }),
                increase: tCommon("a11y.increaseQuantity"),
                decrease: tCommon("a11y.decreaseQuantity"),
              }}
            />
          )}
          {reducible ? (
            <Button variant="outline" size="sm" onClick={() => sendQuantity(line.maxQuantity ?? 1)} disabled={pending}>
              {t("line.reduceTo", { count: line.maxQuantity ?? 1 })}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            onClick={remove}
            disabled={pending}
            aria-label={t("line.removeItem", { name: line.name })}
            className="text-muted-foreground hover:text-danger"
          >
            <Trash2 aria-hidden="true" className="size-4" />
            {tCommon("actions.remove")}
          </Button>
        </div>

        <p role="alert" className={cn("text-sm font-medium text-danger", error ? undefined : "sr-only")}>
          {error}
        </p>
      </div>
    </li>
  );
}
