"use client";

import { useId, useState, useTransition, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Tag, X } from "lucide-react";
import { applyDiscountAction } from "@/app/[locale]/cart/actions";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useShopErrorMessage } from "./use-shop-error";

/** Rabattcode eingeben bzw. den angewendeten Code wieder entfernen. */
export function DiscountForm({ appliedCode }: { appliedCode: string | null }) {
  const t = useTranslations("cart");
  const tc = useTranslations("common");
  const translateError = useShopErrorMessage();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const inputId = useId();
  const errorId = `${inputId}-error`;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = code.trim();
    if (value === "") {
      setError(t("discount.empty"));
      return;
    }
    startTransition(async () => {
      const result = await applyDiscountAction({ code: value });
      if (result.ok) {
        setError(null);
        setCode("");
      } else {
        setError(translateError(result.code));
      }
    });
  };

  const remove = () => {
    startTransition(async () => {
      const result = await applyDiscountAction({ code: null });
      setError(result.ok ? null : translateError(result.code));
    });
  };

  if (appliedCode) {
    return (
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-muted px-3 py-2">
          <p className="flex min-w-0 items-center gap-2 text-sm text-foreground">
            <Tag aria-hidden="true" className="size-4 shrink-0 text-accent" />
            <span className="sr-only">{t("discount.applied")}: </span>
            <span className="truncate font-medium">{appliedCode}</span>
          </p>
          <Button variant="ghost" size="sm" onClick={remove} loading={pending} loadingLabel={tc("a11y.loading")} aria-label={t("discount.remove", { code: appliedCode })}>
            <X aria-hidden="true" className="size-4" />
          </Button>
        </div>
        <p role="alert" className={error ? "text-sm font-medium text-danger" : "sr-only"}>
          {error}
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-1.5">
      <Label htmlFor={inputId}>{t("discount.label")}</Label>
      <div className="flex gap-2">
        <Input
          id={inputId}
          name="code"
          value={code}
          onChange={(event) => {
            setCode(event.target.value);
            if (error) setError(null);
          }}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={64}
          placeholder={t("discount.placeholder")}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className="min-w-0 flex-1"
        />
        <Button type="submit" variant="outline" loading={pending} loadingLabel={tc("a11y.loading")}>
          {t("discount.apply")}
        </Button>
      </div>
      <p id={errorId} role="alert" className={error ? "text-sm font-medium text-danger" : "sr-only"}>
        {error}
      </p>
    </form>
  );
}
