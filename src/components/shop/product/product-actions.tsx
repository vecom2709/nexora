"use client";

import { useState, useTransition } from "react";
import { GitCompareArrows, Heart } from "lucide-react";
import { useTranslations } from "next-intl";
import { toggleWishlistAction } from "@/app/[locale]/wishlist/actions";
import { useToast } from "@/components/ui/toast";
import { useErrorMessage } from "@/components/ui/use-error-message";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/ui/cn";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { MAX_COMPARE } from "./compare-list";
import { useCompare } from "./use-compare";

const buttonClasses =
  "inline-flex min-h-11 items-center gap-2 rounded-md border px-4 text-sm font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60";

export type WishlistButtonProps = {
  productId: string;
  productName: string;
  initialInWishlist: boolean;
  className?: string;
};

/** Merken/Entfernen. aria-pressed zeigt den Zustand; Fehler erscheinen als Hinweis. */
export function WishlistButton({ productId, productName, initialInWishlist, className }: WishlistButtonProps) {
  const t = useTranslations("wishlist");
  const translateError = useErrorMessage();
  const { toast } = useToast();
  const [inWishlist, setInWishlist] = useState(initialInWishlist);
  const [pending, startTransition] = useTransition();

  const onClick = () => {
    const add = !inWishlist;
    startTransition(async () => {
      const result = await toggleWishlistAction({ productId, add }).catch(() => ({ ok: false as const, code: "network" }));
      if (result.ok) {
        setInWishlist(result.data.inWishlist);
        toast({
          tone: "success",
          title: result.data.inWishlist ? t("button.added", { name: productName }) : t("button.removed", { name: productName }),
        });
      } else {
        toast({ tone: "danger", title: translateError(result.code) });
      }
    });
  };

  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1", className)}>
      <button
        type="button"
        onClick={onClick}
        disabled={pending}
        aria-pressed={inWishlist}
        className={cn(buttonClasses, inWishlist ? "border-accent bg-accent-soft text-foreground" : "border-border-strong text-foreground hover:bg-muted")}
      >
        <Heart aria-hidden="true" className={cn("size-4", inWishlist && "fill-current text-accent")} />
        {inWishlist ? t("button.remove") : t("button.add")}
      </button>
      {inWishlist ? (
        <Link href={SHOP_ROUTES.wishlist} className="rounded-xs text-sm text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover">
          {t("button.view")}
        </Link>
      ) : null}
    </div>
  );
}

export type CompareButtonProps = { productId: string; className?: string };

/** Zum Vergleich hinzufuegen (hoechstens 4, nur im Browser gespeichert). */
export function CompareButton({ productId, className }: CompareButtonProps) {
  const tCompare = useTranslations("catalog");
  const { ids, ready, toggle } = useCompare();
  const [message, setMessage] = useState<string | null>(null);
  const selected = ids.includes(productId.toLowerCase());

  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1", className)}>
      <button
        type="button"
        disabled={!ready}
        aria-pressed={selected}
        onClick={() => {
          const outcome = toggle(productId);
          setMessage(outcome.full ? tCompare("compare.full", { max: MAX_COMPARE }) : null);
        }}
        className={cn(buttonClasses, selected ? "border-accent bg-accent-soft text-foreground" : "border-border-strong text-foreground hover:bg-muted")}
      >
        <GitCompareArrows aria-hidden="true" className="size-4" />
        {selected ? tCompare("compare.remove") : tCompare("compare.add")}
      </button>
      {selected || ids.length > 0 ? (
        <Link href={SHOP_ROUTES.compare} className="rounded-xs text-sm text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover">
          {tCompare("compare.view", { count: ids.length })}
        </Link>
      ) : null}
      <p aria-live="polite" className="w-full text-sm text-warning empty:hidden">
        {message}
      </p>
    </div>
  );
}
