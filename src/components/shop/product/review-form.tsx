"use client";

import { useId, useState } from "react";
import { CheckCircle2, Star } from "lucide-react";
import { useTranslations } from "next-intl";
import { submitReviewAction } from "@/app/[locale]/product/[slug]/review/actions";
import { useFormAction } from "@/components/shop/account/form-helpers";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useErrorMessage } from "@/components/ui/use-error-message";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/ui/cn";
import { SHOP_ROUTES } from "@/lib/ui/routes";

export type ReviewFormProps = {
  orderItemId: string;
  productSlug: string;
  limits: { title: number; body: number; author: number };
};

const fieldClasses =
  "w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-base text-foreground transition-[border-color] duration-150 placeholder:text-subtle focus-visible:border-ring focus-visible:outline-offset-0 aria-[invalid=true]:border-danger";

/**
 * Formular fuer eine Bewertung (Sterne als Radiogruppe, Titel, Text, angezeigter Name).
 * Abgeschickt wird ueber useFormAction (onSubmit), damit Titel, Text und Name bei einem Fehler
 * (z. B. fehlende Sterne) erhalten bleiben; ein reines <form action> setzt das Formular zurueck.
 */
export function ReviewForm({ orderItemId, productSlug, limits }: ReviewFormProps) {
  const t = useTranslations("reviews");
  const translateError = useErrorMessage();
  const baseId = useId();
  const [rating, setRating] = useState(0);
  const { state, pending, formProps } = useFormAction(submitReviewAction);

  if (state?.ok) {
    return (
      <div role="status" className="flex flex-col items-start gap-4 rounded-xl border border-border bg-surface p-6">
        <CheckCircle2 aria-hidden="true" className="size-8 text-success" />
        <h2 className="text-xl font-semibold text-foreground">{t("form.success.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("form.success.text")}</p>
        <Link href={SHOP_ROUTES.product(productSlug)} className="rounded-xs text-sm font-medium text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover">
          {t("form.success.back")}
        </Link>
      </div>
    );
  }

  const fieldError = (name: string): string | null => {
    const message = state && !state.ok ? state.fieldErrors?.[name]?.[0] : undefined;
    if (!message) return null;
    return message === "ratingRequired" || message === "tooLong" ? t(`form.errors.${message}`) : t("form.errors.invalid");
  };
  const generalError = state && !state.ok && !state.fieldErrors ? translateError(state.code) : null;
  const ratingError = fieldError("rating");

  return (
    <form {...formProps} className="flex flex-col gap-6">
      <input type="hidden" name="orderItemId" value={orderItemId} />
      {generalError ? <Alert tone="danger" title={generalError} live /> : null}

      <fieldset aria-describedby={ratingError ? `${baseId}-rating-error` : undefined} className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium text-foreground">
          {t("form.rating")} <span aria-hidden="true">*</span>
          <span className="sr-only"> ({t("form.required")})</span>
        </legend>
        <div className="flex flex-wrap gap-1">
          {[1, 2, 3, 4, 5].map((value) => (
            <label
              key={value}
              className="relative inline-flex size-11 cursor-pointer items-center justify-center rounded-md has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring"
            >
              <input
                type="radio"
                name="rating"
                value={value}
                checked={rating === value}
                onChange={() => setRating(value)}
                required
                className="sr-only"
              />
              <Star aria-hidden="true" className={cn("size-7", value <= rating ? "fill-current text-warning" : "text-border-strong")} />
              <span className="sr-only">{t("form.stars", { count: value })}</span>
            </label>
          ))}
        </div>
        {ratingError ? (
          <p id={`${baseId}-rating-error`} className="text-sm text-danger">
            {ratingError}
          </p>
        ) : null}
      </fieldset>

      <TextField id={`${baseId}-title`} name="title" label={t("form.title")} maxLength={limits.title} error={fieldError("title")} />
      <TextField id={`${baseId}-body`} name="body" label={t("form.body")} maxLength={limits.body} error={fieldError("body")} multiline hint={t("form.bodyHint")} />
      <TextField id={`${baseId}-author`} name="authorName" label={t("form.author")} maxLength={limits.author} error={fieldError("authorName")} hint={t("form.authorHint")} autoComplete="nickname" />

      <p className="text-xs text-muted-foreground">{t("form.moderationNote")}</p>
      <div>
        <Button type="submit" size="lg" loading={pending} loadingLabel={t("form.sending")}>
          {t("form.submit")}
        </Button>
      </div>
    </form>
  );
}

function TextField(props: {
  id: string;
  name: string;
  label: string;
  maxLength: number;
  error: string | null;
  hint?: string;
  multiline?: boolean;
  autoComplete?: string;
}) {
  const describedBy = [props.hint ? `${props.id}-hint` : null, props.error ? `${props.id}-error` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={props.id} className="text-sm font-medium text-foreground">
        {props.label}
      </label>
      {props.multiline ? (
        <textarea
          id={props.id}
          name={props.name}
          rows={6}
          maxLength={props.maxLength}
          aria-invalid={props.error ? true : undefined}
          aria-describedby={describedBy}
          className={fieldClasses}
        />
      ) : (
        <input
          id={props.id}
          name={props.name}
          type="text"
          maxLength={props.maxLength}
          autoComplete={props.autoComplete ?? "off"}
          aria-invalid={props.error ? true : undefined}
          aria-describedby={describedBy}
          className={cn(fieldClasses, "h-11")}
        />
      )}
      {props.hint ? (
        <p id={`${props.id}-hint`} className="text-xs text-muted-foreground">
          {props.hint}
        </p>
      ) : null}
      {props.error ? (
        <p id={`${props.id}-error`} className="text-sm text-danger">
          {props.error}
        </p>
      ) : null}
    </div>
  );
}
