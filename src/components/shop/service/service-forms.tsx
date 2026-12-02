"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ActionMessage, Alert } from "@/components/ui/alert";
import { RadioGroup } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/form-buttons";
import { Input, Select, Textarea } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { useErrorMessage } from "@/components/ui/use-error-message";
import { useFieldErrors, useFormAction } from "../account/form-helpers";
import {
  createAccountReturnAction,
  createAccountTicketAction,
  createGuestReturnAction,
  createGuestTicketAction,
  removeWishlistItemAction,
  replyAccountTicketAction,
  replyGuestTicketAction,
  submitReviewAction,
} from "./service-actions";

const TICKET_TYPES = ["question", "delivery", "complaint", "return", "payment", "other"] as const;
const RETURN_REASONS_BY_KIND = {
  return: ["withdrawal", "other"],
  complaint: ["defect", "damaged", "wrong_item", "not_as_described", "other"],
} as const;

/* ------------------------------------------------------------------ */
/* Anfragen                                                            */
/* ------------------------------------------------------------------ */

export type OrderOption = { value: string; label: string };

/** Neue Anfrage im Kundenkonto. */
export function AccountTicketForm({ orders, defaultOrderId, defaultType }: { orders: OrderOption[]; defaultOrderId?: string; defaultType?: string }) {
  const t = useTranslations("account");
  const tc = useTranslations("common");
  const locale = useLocale();
  const translate = useErrorMessage();
  const { state, pending, formProps } = useFormAction(createAccountTicketAction);
  const error = useFieldErrors(state);
  const type = (TICKET_TYPES as readonly string[]).includes(defaultType ?? "") ? defaultType : "question";

  return (
    <form {...formProps} className="flex flex-col gap-5">
      <input type="hidden" name="locale" value={locale} />
      <ActionMessage result={state?.ok ? null : state} translate={translate} />
      <Field label={t("support.form.type")} error={error("type")} required>
        <Select name="type" defaultValue={type} options={TICKET_TYPES.map((value) => ({ value, label: t(`support.types.${value}`) }))} />
      </Field>
      <Field label={t("support.form.order")} error={error("orderId")} optionalLabel={tc("form.optional")}>
        <Select name="orderId" defaultValue={defaultOrderId ?? ""} options={[{ value: "", label: t("support.form.orderNone") }, ...orders]} />
      </Field>
      <Field label={t("support.form.subject")} error={error("subject")} required>
        <Input name="subject" maxLength={200} autoComplete="off" />
      </Field>
      <Field label={t("support.form.message")} hint={type === "complaint" ? t("support.form.complaintHint") : undefined} error={error("message")} required>
        <Textarea name="message" rows={6} maxLength={5000} />
      </Field>
      <div>
        <SubmitButton pending={pending} loadingLabel={tc("a11y.loading")}>
          {t("support.form.submit")}
        </SubmitButton>
      </div>
    </form>
  );
}

/** Kontaktformular fuer Gaeste (ohne Konto). */
export function GuestTicketForm({ privacyHref }: { privacyHref: string }) {
  const t = useTranslations("account");
  const tc = useTranslations("common");
  const locale = useLocale();
  const translate = useErrorMessage();
  const { state, pending, formProps } = useFormAction(createGuestTicketAction);
  const error = useFieldErrors(state);

  // Der Zugangslink zum Verlauf kommt nur per E-Mail an die angegebene Adresse; hier nur die Bestaetigung.
  if (state?.ok) {
    return (
      <Alert tone="success" live title={t("support.thread.created", { number: state.data.number })}>
        <p>{t("support.guest.intro")}</p>
        <p className="mt-2">{t("support.guest.keepLink")}</p>
      </Alert>
    );
  }

  return (
    <form {...formProps} className="flex flex-col gap-5">
      <input type="hidden" name="locale" value={locale} />
      {/* Fuer Menschen unsichtbar; Bots fuellen es aus. */}
      <div aria-hidden="true" className="hidden">
        <label>
          Website
          <input type="text" name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
        </label>
      </div>
      <ActionMessage result={state?.ok ? null : state} translate={translate} />
      <Field label={t("support.form.email")} error={error("email")} required>
        <Input name="email" type="email" autoComplete="email" maxLength={254} />
      </Field>
      <Field label={t("support.form.orderNumber")} hint={t("support.form.orderNumberHint")} error={error("orderNumber")} optionalLabel={tc("form.optional")}>
        <Input name="orderNumber" maxLength={40} autoComplete="off" placeholder="O-2026-000123" />
      </Field>
      <Field label={t("support.form.type")} error={error("type")} required>
        <Select name="type" defaultValue="question" options={TICKET_TYPES.map((value) => ({ value, label: t(`support.types.${value}`) }))} />
      </Field>
      <Field label={t("support.form.subject")} error={error("subject")} required>
        <Input name="subject" maxLength={200} autoComplete="off" />
      </Field>
      <Field label={t("support.form.message")} error={error("message")} required>
        <Textarea name="message" rows={6} maxLength={5000} />
      </Field>
      <p className="text-sm text-muted-foreground">
        {t("support.guest.privacy")}{" "}
        <a href={privacyHref} className="rounded-xs font-medium text-accent underline underline-offset-4">
          {t("support.guest.privacyLink")}
        </a>
      </p>
      <div>
        <SubmitButton pending={pending} loadingLabel={tc("a11y.loading")}>
          {t("support.form.submit")}
        </SubmitButton>
      </div>
    </form>
  );
}

/** Antwort im Verlauf: Konto (ticketId) oder Gast (Nummer + Token). */
export function TicketReplyForm(props: { ticketId: string } | { number: string; token: string }) {
  const t = useTranslations("account");
  const tc = useTranslations("common");
  const translate = useErrorMessage();
  const action = "ticketId" in props ? replyAccountTicketAction : replyGuestTicketAction;
  const { state, pending, formProps } = useFormAction(action);
  const error = useFieldErrors(state);
  const formRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    if (state?.ok) formRef.current?.reset();
  }, [state]);

  return (
    <form ref={formRef} {...formProps} className="flex flex-col gap-4">
      {"ticketId" in props ? (
        <input type="hidden" name="ticketId" value={props.ticketId} />
      ) : (
        <>
          <input type="hidden" name="number" value={props.number} />
          <input type="hidden" name="token" value={props.token} />
        </>
      )}
      <ActionMessage result={state} success={t("support.thread.replySent")} translate={translate} />
      <Field label={t("support.thread.replyLabel")} error={error("message")} required>
        <Textarea name="message" rows={4} maxLength={5000} />
      </Field>
      <div>
        <SubmitButton pending={pending} loadingLabel={tc("a11y.loading")}>
          {t("support.thread.replySubmit")}
        </SubmitButton>
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Retouren                                                            */
/* ------------------------------------------------------------------ */

export type ReturnFormItem = { orderItemId: string; name: string; variantTitle: string; quantity: number; available: number };

export type ReturnFormProps = {
  orderId: string;
  items: ReturnFormItem[];
  withdrawalOpen: boolean;
  complaintOpen: boolean;
  withdrawalDays: number;
  /** Bereits uebersetzter Fristhinweis (Datum serverseitig formatiert). */
  deadlineText: string;
  /** Gastzugang ueber den Link der Bestellbestaetigung. */
  guest?: { orderNumber: string; token: string };
};

export function ReturnForm({ orderId, items, withdrawalOpen, complaintOpen, withdrawalDays, deadlineText, guest }: ReturnFormProps) {
  const t = useTranslations("account");
  const tc = useTranslations("common");
  const locale = useLocale();
  const translate = useErrorMessage();
  const { state, pending, formProps } = useFormAction(guest ? createGuestReturnAction : createAccountReturnAction);
  const error = useFieldErrors(state);
  const [kind, setKind] = useState<"return" | "complaint">(withdrawalOpen ? "return" : "complaint");
  const reasons = RETURN_REASONS_BY_KIND[kind];

  if (guest && state?.ok) {
    return (
      <Alert tone="success" live title={t("returns.form.successTitle")}>
        {t("returns.form.success", { number: state.data.number })}
      </Alert>
    );
  }

  const kindOptions = [
    { value: "return", label: t("returns.form.kindReturn"), description: t("returns.form.kindReturnHint", { days: withdrawalDays }), disabled: !withdrawalOpen },
    { value: "complaint", label: t("returns.form.kindComplaint"), description: t("returns.form.kindComplaintHint"), disabled: !complaintOpen },
  ];

  return (
    <form {...formProps} className="flex flex-col gap-6">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="orderId" value={orderId} />
      {guest ? (
        <>
          <input type="hidden" name="orderNumber" value={guest.orderNumber} />
          <input type="hidden" name="token" value={guest.token} />
        </>
      ) : null}
      <ActionMessage result={state?.ok ? null : state} translate={translate} />
      <p className="text-sm text-muted-foreground">{deadlineText}</p>
      <RadioGroup
        legend={t("returns.form.kind")}
        name="kind"
        value={kind}
        onValueChange={(value) => setKind(value === "complaint" ? "complaint" : "return")}
        options={kindOptions}
        variant="cards"
        error={error("kind")}
      />
      <Field label={t("returns.form.reason")} error={error("reason")} required>
        <Select key={kind} name="reason" defaultValue={reasons[0]} options={reasons.map((value) => ({ value, label: t(`returns.reasons.${value}`) }))} />
      </Field>
      <fieldset className="flex flex-col gap-3" aria-describedby={error("items") ? "return-items-error" : undefined}>
        <legend className="mb-2 text-sm font-medium text-foreground">{t("returns.form.items")}</legend>
        <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
          {items.map((item) => (
            <li key={item.orderItemId} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="flex min-w-0 flex-col text-sm">
                <span className="font-medium text-foreground">{item.name}</span>
                <span className="text-muted-foreground">
                  {[item.variantTitle, t("returns.form.ordered", { count: item.quantity }), t("returns.form.available", { count: item.available })].filter(Boolean).join(" · ")}
                </span>
              </div>
              <Field label={t("returns.form.quantityFor", { name: item.name })} hideLabel className="w-28">
                <Select
                  name={`qty_${item.orderItemId}`}
                  defaultValue="0"
                  disabled={item.available === 0}
                  options={Array.from({ length: item.available + 1 }, (_, n) => ({ value: String(n), label: String(n) }))}
                />
              </Field>
            </li>
          ))}
        </ul>
        {error("items") ? (
          <p id="return-items-error" className="text-sm font-medium text-danger">
            {t("returns.form.noItems")}
          </p>
        ) : null}
      </fieldset>
      <Field label={t("returns.form.note")} error={error("note")} optionalLabel={tc("form.optional")}>
        <Textarea name="note" rows={4} maxLength={2000} placeholder={t("returns.form.notePlaceholder")} />
      </Field>
      <div>
        <SubmitButton pending={pending} loadingLabel={tc("a11y.loading")}>
          {t("returns.form.submit")}
        </SubmitButton>
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Wunschliste und Bewertungen                                         */
/* ------------------------------------------------------------------ */

export function WishlistRemoveButton({ productId, name }: { productId: string; name: string }) {
  const t = useTranslations("account");
  const tc = useTranslations("common");
  const locale = useLocale();
  const { toast } = useToast();
  const translate = useErrorMessage();
  const { state, pending, formProps } = useFormAction(removeWishlistItemAction);
  const seen = useRef<typeof state>(null);

  useEffect(() => {
    if (!state || seen.current === state) return;
    seen.current = state;
    toast(state.ok ? { title: t("wishlist.removed"), tone: "success" } : { title: translate(state.code), tone: "danger" });
  }, [state, t, toast, translate]);

  return (
    <form {...formProps}>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="productId" value={productId} />
      <SubmitButton variant="ghost" size="sm" pending={pending} loadingLabel={tc("a11y.loading")} aria-label={t("wishlist.removeLabel", { name })}>
        {t("wishlist.remove")}
      </SubmitButton>
    </form>
  );
}

export function ReviewForm({ orderItemId, productName }: { orderItemId: string; productName: string }) {
  const t = useTranslations("account");
  const tc = useTranslations("common");
  const locale = useLocale();
  const translate = useErrorMessage();
  const { state, pending, formProps } = useFormAction(submitReviewAction);
  const error = useFieldErrors(state);

  if (state?.ok) {
    return (
      <Alert tone="success" live>
        {state.data.status === "published" ? t("reviews.published") : t("reviews.submitted")}
      </Alert>
    );
  }

  return (
    <form {...formProps} className="flex flex-col gap-4">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="orderItemId" value={orderItemId} />
      <ActionMessage result={state} translate={translate} />
      <RadioGroup
        legend={t("reviews.ratingFor", { name: productName })}
        name="rating"
        options={[5, 4, 3, 2, 1].map((n) => ({ value: String(n), label: t("reviews.stars", { count: n }) }))}
        error={error("rating")}
        required
      />
      <Field label={t("reviews.reviewTitle")} error={error("title")} optionalLabel={tc("form.optional")}>
        <Input name="title" maxLength={120} />
      </Field>
      <Field label={t("reviews.body")} error={error("body")} optionalLabel={tc("form.optional")}>
        <Textarea name="body" rows={4} maxLength={4000} />
      </Field>
      <Field label={t("reviews.authorName")} hint={t("reviews.authorNameHint")} error={error("authorName")} optionalLabel={tc("form.optional")}>
        <Input name="authorName" maxLength={60} autoComplete="given-name" />
      </Field>
      <div>
        <SubmitButton pending={pending} loadingLabel={tc("a11y.loading")}>
          {t("reviews.submit")}
        </SubmitButton>
      </div>
    </form>
  );
}
