"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Image from "next/image";
import { GitCompareArrows, ImageOff, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { loadCompareItemsAction } from "@/app/[locale]/compare/actions";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EmptyState, Skeleton } from "@/components/ui/layout";
import { useErrorMessage } from "@/components/ui/use-error-message";
import { Link } from "@/i18n/navigation";
import { formatMoney } from "@/lib/money";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import type { CompareItem } from "@/server/contracts";
import { formatAverage, RatingStars } from "./rating-stars";
import { useCompare } from "./use-compare";

/** Ergebnis je IDs-Schluessel; passt der Schluessel nicht zur aktuellen Liste, wird (neu) geladen. */
type LoadState = { status: "idle" } | { status: "ready"; items: CompareItem[]; key: string } | { status: "error"; code: string; key: string };

/** Vergleichstabelle: Produkte als Spalten, Merkmale als Zeilen. Fehlende Werte bleiben leer (als "–" gekennzeichnet). */
export function CompareView() {
  const t = useTranslations("catalog");
  const locale = useLocale();
  const translateError = useErrorMessage();
  const { ids, ready, remove, clear } = useCompare();
  const key = ids.join(",");
  const [state, setState] = useState<LoadState>({ status: "idle" });

  useEffect(() => {
    if (!ready || ids.length === 0) return;
    let cancelled = false;
    loadCompareItemsAction({ productIds: ids })
      .then((result) => {
        if (cancelled) return;
        setState(result.ok ? { status: "ready", items: result.data, key } : { status: "error", code: result.code, key });
      })
      .catch(() => {
        if (!cancelled) setState({ status: "error", code: "network", key });
      });
    return () => {
      cancelled = true;
    };
    // key fasst die IDs zusammen; ids selbst ist je Aenderung ein neues Feld.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, key]);

  const items = state.status === "ready" && state.key === key ? state.items : null;
  const failed = state.status === "error" && state.key === key ? state.code : null;
  const attributeNames = useMemo(() => {
    const names: string[] = [];
    for (const item of items ?? []) for (const name of Object.keys(item.attributes)) if (!names.includes(name)) names.push(name);
    return names.sort((a, b) => a.localeCompare(b, locale, { numeric: true }));
  }, [items, locale]);

  if (!ready || (ids.length > 0 && items === null && failed === null)) {
    return (
      <div aria-busy="true" aria-live="polite" className="flex flex-col gap-4">
        <span className="sr-only">{t("compare.loading")}</span>
        <Skeleton className="h-48 w-full rounded-xl" />
        <Skeleton className="h-24 w-full rounded-xl" />
      </div>
    );
  }

  if (ids.length === 0) {
    return (
      <EmptyState
        icon={<GitCompareArrows />}
        title={t("compare.empty.title")}
        description={t("compare.empty.text")}
        action={
          <Button asChild variant="outline">
            <Link href={SHOP_ROUTES.home}>{t("compare.empty.cta")}</Link>
          </Button>
        }
      />
    );
  }

  if (failed !== null) {
    return <Alert tone="danger" title={translateError(failed)} live />;
  }

  const visible = items ?? [];
  const hiddenCount = ids.length - visible.length;

  return (
    <div className="flex flex-col gap-4">
      {hiddenCount > 0 ? <p className="text-sm text-muted-foreground">{t("compare.unavailable", { count: hiddenCount })}</p> : null}
      {visible.length === 0 ? null : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[36rem] border-collapse text-left text-sm">
            <caption className="sr-only">{t("compare.caption")}</caption>
            <thead>
              <tr>
                <td className="w-40 border-b border-border p-3" />
                {visible.map((item) => (
                  <th key={item.productId} scope="col" className="border-b border-l border-border p-3 align-top font-normal">
                    <div className="flex flex-col gap-2">
                      <div className="relative aspect-square w-full max-w-40 overflow-hidden rounded-lg bg-muted">
                        {item.imageUrl ? (
                          <Image src={item.imageUrl} alt="" fill sizes="10rem" className="object-cover" />
                        ) : (
                          <div className="flex size-full items-center justify-center text-subtle">
                            <ImageOff aria-hidden="true" className="size-6" />
                          </div>
                        )}
                      </div>
                      <Link href={SHOP_ROUTES.product(item.slug)} className="rounded-xs font-medium text-foreground underline-offset-4 hover:underline">
                        {item.name}
                      </Link>
                      <button
                        type="button"
                        onClick={() => remove(item.productId)}
                        className="inline-flex min-h-9 items-center gap-1 self-start rounded-md text-xs text-muted-foreground hover:text-foreground"
                      >
                        <X aria-hidden="true" className="size-3.5" />
                        {t("compare.removeItem")}
                        <span className="sr-only">: {item.name}</span>
                      </button>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <Row label={t("compare.rows.price")}>
                {visible.map((item) => (
                  <td key={item.productId} className="border-l border-border p-3 font-semibold tabular-nums">
                    {t("compare.fromPrice", { price: formatMoney(item.fromPriceCents, locale) })}
                  </td>
                ))}
              </Row>
              <Row label={t("compare.rows.availability")}>
                {visible.map((item) => (
                  <td key={item.productId} className="border-l border-border p-3">
                    {item.available ? t("compare.available") : t("compare.notAvailable")}
                  </td>
                ))}
              </Row>
              <Row label={t("compare.rows.brand")}>
                {visible.map((item) => (
                  <Cell key={item.productId} value={item.brand} />
                ))}
              </Row>
              <Row label={t("compare.rows.category")}>
                {visible.map((item) => (
                  <Cell key={item.productId} value={item.categoryName} />
                ))}
              </Row>
              <Row label={t("compare.rows.rating")}>
                {visible.map((item) => (
                  <td key={item.productId} className="border-l border-border p-3">
                    {item.rating && item.rating.average !== null ? (
                      <span className="inline-flex flex-wrap items-center gap-2">
                        <RatingStars
                          value={item.rating.average}
                          size="sm"
                          label={t("compare.ratingLabel", { average: formatAverage(item.rating.average, locale), count: item.rating.count })}
                        />
                        <span aria-hidden="true" className="tabular-nums">
                          {formatAverage(item.rating.average, locale)} ({item.rating.count})
                        </span>
                      </span>
                    ) : (
                      <span className="text-muted-foreground">{t("compare.noRating")}</span>
                    )}
                  </td>
                ))}
              </Row>
              {attributeNames.map((name) => (
                <Row key={name} label={name}>
                  {visible.map((item) => (
                    <Cell key={item.productId} value={item.attributes[name] ?? null} />
                  ))}
                </Row>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div>
        <Button type="button" variant="outline" onClick={clear}>
          {t("compare.clear")}
        </Button>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <tr className="border-b border-border last:border-b-0">
      <th scope="row" className="w-40 bg-muted/40 p-3 align-top font-medium text-foreground">
        {label}
      </th>
      {children}
    </tr>
  );
}

function Cell({ value }: { value: string | null }) {
  const t = useTranslations("catalog");
  return (
    <td className="border-l border-border p-3 align-top">
      {value ? value : <span className="text-muted-foreground">–<span className="sr-only"> {t("compare.noValue")}</span></span>}
    </td>
  );
}
