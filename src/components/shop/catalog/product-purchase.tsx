"use client";

import { useId, useMemo, useState, useTransition, type FormEvent } from "react";
import { ShoppingBag, Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { addToCartAction } from "@/app/[locale]/cart/actions";
import { FormMessage } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { QuantityStepper } from "@/components/ui/quantity-stepper";
import { useToast } from "@/components/ui/toast";
import { useErrorMessage } from "@/components/ui/use-error-message";
import { Link } from "@/i18n/navigation";
import type { ActionResult } from "@/lib/ui/action";
import { cn } from "@/lib/ui/cn";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import type { Tone } from "@/lib/ui/status";
import type { TaxHint } from "./listing";
import { OmnibusPrice } from "./omnibus-price";
import {
  buildVariantModel,
  initialSelection,
  isValueSelectable,
  maxQuantityFor,
  resolveVariant,
  selectValue,
  stockState,
  type StockState,
} from "./variant-selection";

export type PurchaseVariant = {
  id: string;
  sku: string;
  title: string;
  options: Record<string, string>;
  priceCents: number;
  compareAtCents: number | null;
  stock: number;
  allowBackorder: boolean;
  available: boolean;
};

export type ProductPurchaseProps = {
  productName: string;
  variants: readonly PurchaseVariant[];
  /** Preishinweis laut Steuereinstellungen (siehe taxHint()). */
  taxHint: TaxHint;
  /** Hoechstmenge je Position im Warenkorb. */
  cartLimit: number;
  /** Lieferzeitspanne in Tagen aus den Versandtarifen; null = nicht ableitbar, kein Hinweis. */
  delivery: { min: number; max: number } | null;
  className?: string;
};

const stockTone: Record<StockState, Tone> = { inStock: "success", low: "warning", backorder: "info", outOfStock: "neutral" };

/** Kaufbereich der Produktseite: Variantenwahl, Preis, Verfuegbarkeit, Menge und "In den Warenkorb". */
export function ProductPurchase({ productName, variants, taxHint, cartLimit, delivery, className }: ProductPurchaseProps) {
  const t = useTranslations("product");
  const common = useTranslations("common");
  const translateError = useErrorMessage();
  const { toast } = useToast();
  const baseId = useId();

  const model = useMemo(() => buildVariantModel(variants), [variants]);
  const [selection, setSelection] = useState(() => initialSelection(model));
  const [quantity, setQuantity] = useState(1);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<ActionResult<{ itemCount: number }> | null>(null);

  const variant = resolveVariant(model, selection) ?? model.rows[0]?.variant ?? null;
  if (!variant) return null;

  const max = maxQuantityFor(variant, cartLimit);
  const canBuy = variant.available && max > 0;
  const effectiveQuantity = Math.min(Math.max(1, quantity), Math.max(1, max));
  const state = stockState(variant);
  const stockLabel = state === "low" ? common("status.stock.low", { count: variant.stock }) : common(`status.stock.${state}`);

  const quantityId = `${baseId}-quantity`;
  const errorId = `${baseId}-error`;
  const failed = result !== null && !result.ok;
  const errorText = failed ? (result.fieldErrors?.quantity?.[0] ?? result.fieldErrors?._form?.[0] ?? translateError(result.code)) : null;

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canBuy || pending) return;
    const input = { variantId: variant.id, quantity: effectiveQuantity };
    startTransition(async () => {
      let outcome: ActionResult<{ itemCount: number }>;
      try {
        outcome = await addToCartAction(input);
      } catch {
        outcome = { ok: false, code: "network" };
      }
      setResult(outcome);
      if (outcome.ok) {
        toast({
          tone: "success",
          title: t("detail.added.title"),
          description: t("detail.added.text", { quantity: input.quantity, name: productName }),
        });
      } else {
        toast({ tone: "danger", title: translateError(outcome.code) });
      }
    });
  };

  return (
    <form onSubmit={onSubmit} noValidate className={cn("flex flex-col gap-6", className)}>
      <div className="flex flex-col gap-2">
        <OmnibusPrice cents={variant.priceCents} compareAtCents={variant.compareAtCents} size="lg" />
        <p className="text-sm text-muted-foreground">
          {t.rich(`tax.${taxHint}`, {
            link: (chunks) => (
              <Link href={SHOP_ROUTES.legal.shippingPayment} className="rounded-xs text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover">
                {chunks}
              </Link>
            ),
          })}
        </p>
      </div>

      {model.groups.map((group, groupIndex) => {
        const selected = group.values.find((entry) => entry.value === selection[groupIndex]);
        return (
          <fieldset key={group.name ?? "variant"} className="flex flex-col gap-2.5">
            <legend className="mb-2.5 text-sm font-medium text-foreground">
              {group.name ?? t("detail.variant")}
              {selected ? <span className="font-normal text-muted-foreground">: {selected.label}</span> : null}
            </legend>
            <div className="flex flex-wrap gap-2">
              {group.values.map((entry) => {
                const checked = entry.value === selection[groupIndex];
                const selectable = isValueSelectable(model, selection, groupIndex, entry.value);
                return (
                  <label
                    key={entry.value}
                    className={cn(
                      "relative inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border px-4 py-2 text-sm font-medium transition-colors duration-150",
                      "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                      checked
                        ? "border-foreground bg-foreground text-background"
                        : selectable
                          ? "cursor-pointer border-border-strong text-foreground hover:bg-muted"
                          : "cursor-not-allowed border-dashed border-border text-subtle line-through",
                    )}
                  >
                    <input
                      type="radio"
                      name={`${baseId}-option-${groupIndex}`}
                      value={entry.value}
                      checked={checked}
                      disabled={!selectable && !checked}
                      onChange={() => {
                        setSelection((currentSelection) => selectValue(model, currentSelection, groupIndex, entry.value));
                        setResult(null);
                      }}
                      className="sr-only"
                    />
                    <span>{entry.label}</span>
                    {!selectable ? <span className="sr-only"> – {t("detail.optionUnavailable")}</span> : null}
                  </label>
                );
              })}
            </div>
          </fieldset>
        );
      })}

      <div aria-live="polite" className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Badge tone={stockTone[state]} dot>
          {stockLabel}
        </Badge>
        <span className="text-xs text-subtle">
          {t("detail.sku")}: <span className="font-mono">{variant.sku}</span>
        </span>
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={quantityId} className="text-sm font-medium text-foreground">
              {t("detail.quantity")}
            </label>
            <QuantityStepper
              id={quantityId}
              value={effectiveQuantity}
              onValueChange={(next) => {
                setQuantity(next);
                setResult(null);
              }}
              min={1}
              max={Math.max(1, max)}
              disabled={!canBuy || pending}
              aria-invalid={failed ? true : undefined}
              aria-describedby={failed ? errorId : undefined}
              labels={{
                quantity: common("a11y.quantity"),
                increase: common("a11y.increaseQuantity"),
                decrease: common("a11y.decreaseQuantity"),
              }}
            />
          </div>
          <Button type="submit" size="lg" disabled={!canBuy} loading={pending} loadingLabel={t("detail.adding")} className="min-w-0 flex-1 basis-52">
            {pending ? null : <ShoppingBag aria-hidden="true" className="size-5" />}
            {canBuy ? t("detail.addToCart") : t("detail.soldOut")}
          </Button>
        </div>

        <FormMessage id={errorId} tone="danger">
          {errorText}
        </FormMessage>

        {result?.ok ? (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <span>{t("detail.added.title")}</span>
            <Link href={SHOP_ROUTES.cart} className="rounded-xs font-medium text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover">
              {t("detail.added.viewCart")}
            </Link>
          </p>
        ) : null}
      </div>

      {delivery ? (
        <p className="flex items-start gap-2.5 text-sm text-muted-foreground">
          <Truck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>
            {delivery.min === delivery.max
              ? t("detail.deliverySingle", { days: delivery.max })
              : t("detail.deliveryRange", { min: delivery.min, max: delivery.max })}
          </span>
        </p>
      ) : null}
    </form>
  );
}
