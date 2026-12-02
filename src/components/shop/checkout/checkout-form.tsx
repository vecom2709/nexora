"use client";

import { useEffect, useMemo, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Lock } from "lucide-react";
import { placeOrderAction, quoteCheckoutAction } from "@/app/[locale]/checkout/actions";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { Alert, FormMessage } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox, RadioGroup } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Link, useRouter } from "@/i18n/navigation";
import { formatMoney } from "@/lib/money";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { AddressFields, type CountryOption } from "./address-fields";
import { CheckoutSummary } from "./checkout-summary";
import {
  checkoutFieldErrors,
  createCheckoutSchema,
  CUSTOMER_NOTE_MAX,
  normalizeVatNumber,
  type CheckoutAddressValues,
  type CheckoutFormValues,
} from "./schema";
import type { QuoteView } from "./totals";
import { useShopErrorMessage } from "./use-shop-error";

export type SavedAddressOption = {
  id: string;
  /** Einzeilige Darstellung fuer die Auswahl. */
  label: string;
  address: CheckoutAddressValues;
  vatNumber: string;
  codiceFiscale: string;
  sdiCode: string;
  pec: string;
};

export type CheckoutFormProps = {
  initialValues: CheckoutFormValues;
  initialQuote: QuoteView;
  /** Lieferlaender aus den Einstellungen, Namen in der aktuellen Sprache. */
  shippingCountries: CountryOption[];
  billingCountries: CountryOption[];
  savedAddresses: SavedAddressOption[];
  signedIn: boolean;
  /** false, wenn kein Zahlungsanbieter konfiguriert ist: Bestellen ist dann gesperrt. */
  paymentAvailable: boolean;
};

const QUOTE_DELAY_MS = 350;
/** Anmeldung mit Ruecksprung in die Kasse (die Anmeldeseite prueft ?next= gegen Open Redirects). */
const CHECKOUT_LOGIN_HREF = `${ACCOUNT_ROUTES.login}?next=${encodeURIComponent(SHOP_ROUTES.checkout)}`;
/** Erst ab dieser Laenge wird die USt-IdNr. in die Vorschau einbezogen (vermeidet Pruefungen halber Nummern). */
const VAT_NUMBER_MIN_FOR_QUOTE = 8;

function Section({ step, title, description, children }: { step: number; title: string; description?: string; children: ReactNode }) {
  const headingId = `checkout-section-${step}`;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-6 border-t border-border pt-8 first:border-t-0 first:pt-0">
      <div className="flex items-start gap-4">
        <span
          aria-hidden="true"
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold text-accent tabular-nums"
        >
          {step}
        </span>
        <div className="flex flex-col gap-1">
          <h2 id={headingId} className="font-display text-2xl font-medium tracking-display text-foreground">
            {title}
          </h2>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </div>
      </div>
      {children}
    </section>
  );
}

/** Kasse auf einer Seite: Kontakt, Lieferadresse, Rechnung, Versandart, Anmerkung, Zusammenfassung, Bestell-Button. */
export function CheckoutForm({
  initialValues,
  initialQuote,
  shippingCountries,
  billingCountries,
  savedAddresses,
  signedIn,
  paymentAvailable,
}: CheckoutFormProps) {
  const t = useTranslations("checkout");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const locale = useLocale();
  const router = useRouter();
  const translateError = useShopErrorMessage();

  const [values, setValues] = useState<CheckoutFormValues>(initialValues);
  const [quote, setQuote] = useState<QuoteView>(initialQuote);
  const [quoting, setQuoting] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  const [submitting, startSubmit] = useTransition();
  const formRef = useRef<HTMLFormElement | null>(null);

  const schema = useMemo(
    () => createCheckoutSchema({ shipToCountries: shippingCountries.map((country) => country.code) }),
    [shippingCountries],
  );

  const business = values.customerType === "b2b";
  const billingCountry = (values.billingSameAsShipping ? values.shipping.country : values.billing.country).toUpperCase();
  const italianInvoice = billingCountry === "IT";
  const optional = tCommon("form.optional");

  const errorFor = (field: string): string | undefined => {
    const key = fieldErrors[field]?.[0];
    if (!key) return undefined;
    return t.has(`validation.${key}`) ? t(`validation.${key}`) : t("validation.invalid");
  };

  const clearErrors = (...fields: string[]) => {
    setFieldErrors((current) => {
      if (!fields.some((field) => field in current)) return current;
      const next = { ...current };
      for (const field of fields) delete next[field];
      return next;
    });
  };

  const update = (patch: Partial<CheckoutFormValues>) => {
    setValues((current) => ({ ...current, ...patch }));
    clearErrors(...Object.keys(patch));
  };

  const updateAddress = (kind: "shipping" | "billing", patch: Partial<CheckoutAddressValues>) => {
    setValues((current) => ({ ...current, [kind]: { ...current[kind], ...patch } }));
    clearErrors(...Object.keys(patch).map((field) => `${kind}.${field}`));
  };

  const applySavedAddress = (kind: "shipping" | "billing", id: string) => {
    const saved = savedAddresses.find((entry) => entry.id === id);
    if (!saved) return;
    setValues((current) => {
      const fiscalTarget = kind === "billing" || current.billingSameAsShipping;
      return {
        ...current,
        [kind]: { ...saved.address },
        // Steuerangaben der gespeicherten Adresse nur uebernehmen, wo noch nichts eingetragen ist.
        vatNumber: fiscalTarget && current.vatNumber === "" ? saved.vatNumber : current.vatNumber,
        codiceFiscale: fiscalTarget && current.codiceFiscale === "" ? saved.codiceFiscale : current.codiceFiscale,
        sdiCode: fiscalTarget && current.sdiCode === "" ? saved.sdiCode : current.sdiCode,
        pec: fiscalTarget && current.pec === "" ? saved.pec : current.pec,
      };
    });
    setFieldErrors((current) => Object.fromEntries(Object.entries(current).filter(([field]) => !field.startsWith(`${kind}.`))));
  };

  /* ---------------------------------------------------------------- */
  /* Summenvorschau: entprellt, veraltete Antworten werden verworfen   */
  /* ---------------------------------------------------------------- */

  const vatForQuote = business && normalizeVatNumber(values.vatNumber).length >= VAT_NUMBER_MIN_FOR_QUOTE ? normalizeVatNumber(values.vatNumber) : "";
  const shipToCountry = values.shipping.country.toUpperCase();
  // Zaehlt hoch, wenn der Server einen neuen Warenkorbstand geliefert hat (router.refresh) - erzwingt eine neue Vorschau.
  const [quoteVersion, setQuoteVersion] = useState(0);
  const quoteKey = [shipToCountry, billingCountry, values.shippingRateId, values.customerType, vatForQuote, quoteVersion].join("|");
  /** Eingaben, zu denen die angezeigte Vorschau gehoert, und Eingaben der laufenden Anfrage. */
  const appliedKey = useRef(quoteKey);
  const pendingKey = useRef<string | null>(null);
  const requestCounter = useRef(0);

  useEffect(() => {
    if (quoteKey === appliedKey.current && pendingKey.current === null) return;
    if (!/^[A-Z]{2}$/.test(shipToCountry)) return;

    const timer = window.setTimeout(async () => {
      const requestId = ++requestCounter.current;
      pendingKey.current = quoteKey;
      setQuoting(true);
      let result: Awaited<ReturnType<typeof quoteCheckoutAction>>;
      try {
        result = await quoteCheckoutAction({
          shipToCountry,
          billingCountry: /^[A-Z]{2}$/.test(billingCountry) ? billingCountry : shipToCountry,
          shippingRateId: values.shippingRateId || null,
          customerType: values.customerType,
          vatNumber: vatForQuote,
        });
      } catch {
        result = { ok: false, code: "network" };
      }
      // Inzwischen wurde etwas anderes angefragt: diese Antwort ist veraltet.
      if (requestId !== requestCounter.current) return;
      pendingKey.current = null;
      setQuoting(false);
      if (!result.ok) {
        setQuoteError(translateError(result.code));
        return;
      }
      appliedKey.current = quoteKey;
      setQuoteError(null);
      setQuote(result.data);
      // Gewaehlte Versandart gibt es fuer dieses Land nicht (mehr): guenstigste verfuegbare vorwaehlen.
      const options = result.data.shippingOptions;
      if (!options.some((option) => option.rateId === values.shippingRateId)) {
        const fallback = options[0]?.rateId ?? "";
        if (fallback !== values.shippingRateId) setValues((current) => ({ ...current, shippingRateId: fallback }));
      }
    }, QUOTE_DELAY_MS);

    return () => window.clearTimeout(timer);
    // quoteKey fasst alle Eingaben zusammen, die die Summen bestimmen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteKey]);

  /* ---------------------------------------------------------------- */
  /* Absenden                                                          */
  /* ---------------------------------------------------------------- */

  /** Feldfehler des letzten Absendeversuchs - fuer die Fokuslogik, ohne den Effekt an fieldErrors zu binden. */
  const focusErrors = useRef<Record<string, string[]>>({});

  useEffect(() => {
    if (focusRequest === 0) return;
    const form = formRef.current;
    if (!form) return;
    // Erstes fehlerhaftes Feld in Dokumentreihenfolge. Die Versandart ist eine Radiogruppe ohne aria-invalid
    // am einzelnen Eingabefeld; bei einem Fehler an shippingRateId zaehlt die gewaehlte bzw. erste Versandart.
    const shippingInvalid = "shippingRateId" in focusErrors.current;
    const candidates = [...form.querySelectorAll<HTMLElement>('[aria-invalid="true"], input[name="shippingRateId"]')];
    const target = candidates.find((element) => {
      if (element.getAttribute("aria-invalid") === "true") return true;
      if (!shippingInvalid || !(element instanceof HTMLInputElement) || element.name !== "shippingRateId") return false;
      const checked = form.querySelector<HTMLInputElement>('input[name="shippingRateId"]:checked');
      return checked === null || checked === element;
    });
    target?.focus();
  }, [focusRequest]);

  const showErrors = (errors: Record<string, string[]>, message: string) => {
    focusErrors.current = errors;
    setFieldErrors(errors);
    setFormError(message);
    setFocusRequest((count) => count + 1);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;

    const parsed = schema.safeParse(values);
    if (!parsed.success) {
      showErrors(checkoutFieldErrors(parsed.error), t("validation.summary"));
      return;
    }
    setFieldErrors({});
    setFormError(null);

    startSubmit(async () => {
      let result: Awaited<ReturnType<typeof placeOrderAction>>;
      try {
        // Bei Erfolg leitet die Action zu Stripe weiter und kehrt nicht zurueck.
        result = await placeOrderAction(values);
      } catch {
        result = { ok: false, code: "network" };
      }
      if (!result || result.ok) return;
      if (result.fieldErrors && Object.keys(result.fieldErrors).length > 0) {
        showErrors(result.fieldErrors, t("validation.summary"));
        return;
      }
      setFormError(translateError(result.code));
      // Warenkorb oder Verfuegbarkeit haben sich geaendert: aktuellen Stand laden.
      if (["conflict", "cart_item_unavailable", "out_of_stock", "cart_empty", "cart_not_found"].includes(result.code)) router.refresh();
    });
  };

  // Nach router.refresh() liefert der Server eine neue Vorschau (z. B. geaenderte Verfuegbarkeit).
  const [syncedQuote, setSyncedQuote] = useState(initialQuote);
  if (initialQuote !== syncedQuote) {
    setSyncedQuote(initialQuote);
    setQuote((current) => ({ ...current, lines: initialQuote.lines, itemCount: initialQuote.itemCount, hasUnavailable: initialQuote.hasUnavailable }));
    setQuoteVersion((version) => version + 1);
  }

  const shippingOptions = quote.shippingOptions;
  const noShipping = shippingOptions.length === 0 && !quoting && /^[A-Z]{2}$/.test(shipToCountry);
  const blocked = !paymentAvailable || quote.hasUnavailable || quote.lines.length === 0;
  const vatNotConfirmed =
    business &&
    vatForQuote !== "" &&
    quote.tax !== null &&
    quote.tax.regime === "ordinario" &&
    quote.tax.treatment !== "reverse_charge" &&
    shipToCountry !== "IT";

  const savedAddressSelect = (kind: "shipping" | "billing") =>
    savedAddresses.length > 0 ? (
      <Field label={t("savedAddress.label")} hint={t("savedAddress.hint")}>
        <Select
          name={`${kind}.saved`}
          defaultValue=""
          onChange={(event) => applySavedAddress(kind, event.target.value)}
          placeholder={t("savedAddress.placeholder")}
          options={savedAddresses.map((entry) => ({
            value: entry.id,
            label: entry.label,
            disabled:
              kind === "shipping" && !shippingCountries.some((country) => country.code === entry.address.country.toUpperCase()),
          }))}
        />
      </Field>
    ) : null;

  return (
    <form ref={formRef} onSubmit={submit} noValidate className="grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_26rem]">
      <div className="flex min-w-0 flex-col gap-8">
        <Section step={1} title={t("contact.title")} description={t("contact.description")}>
          <Field label={t("contact.email")} required error={errorFor("email")} hint={t("contact.emailHint")}>
            <Input
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              value={values.email}
              onChange={(event) => update({ email: event.target.value })}
              maxLength={254}
            />
          </Field>
          {signedIn ? null : (
            <p className="text-sm text-muted-foreground">
              {t.rich("contact.signInHint", {
                link: (chunks) => (
                  <Link href={CHECKOUT_LOGIN_HREF} className="rounded-xs text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover">
                    {chunks}
                  </Link>
                ),
              })}
            </p>
          )}
        </Section>

        <Section step={2} title={t("shipping.title")}>
          {savedAddressSelect("shipping")}
          <AddressFields
            kind="shipping"
            values={values.shipping}
            onChange={(patch) => updateAddress("shipping", patch)}
            errorFor={errorFor}
            countries={shippingCountries}
            companyRequired={business && values.billingSameAsShipping}
          />
        </Section>

        <Section step={3} title={t("billing.title")}>
          <RadioGroup
            legend={t("billing.customerType")}
            name="customerType"
            variant="cards"
            value={values.customerType}
            onValueChange={(value) => update({ customerType: value === "b2b" ? "b2b" : "b2c" })}
            options={[
              { value: "b2c", label: t("billing.private"), description: t("billing.privateHint") },
              { value: "b2b", label: t("billing.business"), description: t("billing.businessHint") },
            ]}
          />

          <Checkbox
            name="billingSameAsShipping"
            checked={values.billingSameAsShipping}
            onChange={(event) => update({ billingSameAsShipping: event.target.checked })}
            label={t("billing.sameAsShipping")}
          />

          {values.billingSameAsShipping ? null : (
            <div className="flex flex-col gap-5">
              <h3 className="text-base font-semibold text-foreground">{t("billing.addressTitle")}</h3>
              {savedAddressSelect("billing")}
              <AddressFields
                kind="billing"
                values={values.billing}
                onChange={(patch) => updateAddress("billing", patch)}
                errorFor={errorFor}
                countries={billingCountries}
                companyRequired={business}
              />
            </div>
          )}

          {business ? (
            <div className="grid grid-cols-1 gap-x-4 gap-y-5 sm:grid-cols-2">
              <Field
                label={italianInvoice ? t("fiscal.vatNumberIt") : t("fiscal.vatNumber")}
                required
                hint={italianInvoice ? t("fiscal.vatNumberItHint") : t("fiscal.vatNumberHint")}
                error={errorFor("vatNumber")}
                className="sm:col-span-2"
              >
                <Input
                  name="vatNumber"
                  value={values.vatNumber}
                  onChange={(event) => update({ vatNumber: event.target.value })}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  maxLength={20}
                />
              </Field>
              {italianInvoice ? (
                <>
                  <Field label={t("fiscal.sdiCode")} hint={t("fiscal.sdiCodeHint")} error={errorFor("sdiCode")}>
                    <Input
                      name="sdiCode"
                      value={values.sdiCode}
                      onChange={(event) => {
                        update({ sdiCode: event.target.value.toUpperCase() });
                        clearErrors("pec");
                      }}
                      autoComplete="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      maxLength={7}
                    />
                  </Field>
                  <Field label={t("fiscal.pec")} hint={t("fiscal.pecHint")} error={errorFor("pec")}>
                    <Input
                      name="pec"
                      type="email"
                      inputMode="email"
                      value={values.pec}
                      onChange={(event) => {
                        update({ pec: event.target.value });
                        clearErrors("sdiCode");
                      }}
                      autoComplete="off"
                      maxLength={254}
                    />
                  </Field>
                  <Field
                    label={t("fiscal.codiceFiscale")}
                    optionalLabel={optional}
                    hint={t("fiscal.codiceFiscaleBusinessHint")}
                    error={errorFor("codiceFiscale")}
                    className="sm:col-span-2"
                  >
                    <Input
                      name="codiceFiscale"
                      value={values.codiceFiscale}
                      onChange={(event) => update({ codiceFiscale: event.target.value.toUpperCase() })}
                      autoComplete="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      maxLength={16}
                    />
                  </Field>
                </>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-col gap-5">
              <Checkbox
                name="invoiceRequested"
                checked={values.invoiceRequested}
                onChange={(event) => update({ invoiceRequested: event.target.checked })}
                label={t("fiscal.invoiceRequested")}
                description={t("fiscal.invoiceRequestedHint")}
              />
              {values.invoiceRequested && italianInvoice ? (
                <Field label={t("fiscal.codiceFiscale")} required hint={t("fiscal.codiceFiscaleHint")} error={errorFor("codiceFiscale")}>
                  <Input
                    name="codiceFiscale"
                    value={values.codiceFiscale}
                    onChange={(event) => update({ codiceFiscale: event.target.value.toUpperCase() })}
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    maxLength={16}
                  />
                </Field>
              ) : null}
            </div>
          )}
        </Section>

        <Section step={4} title={t("delivery.title")}>
          {quoteError ? (
            <Alert tone="danger" live>
              {quoteError}
            </Alert>
          ) : null}
          {noShipping ? (
            <Alert tone="warning" live>
              {tErrors("codes.shipping_unavailable")}
            </Alert>
          ) : (
            <RadioGroup
              legend={t("delivery.legend")}
              hideLegend
              name="shippingRateId"
              variant="cards"
              required
              value={values.shippingRateId}
              onValueChange={(value) => update({ shippingRateId: value })}
              error={errorFor("shippingRateId")}
              options={shippingOptions.map((option) => ({
                value: option.rateId,
                label: (
                  <span className="flex items-baseline justify-between gap-4">
                    <span>{option.name}</span>
                    <span className="tabular-nums">{option.priceCents === 0 ? t("summary.free") : formatMoney(option.priceCents, locale)}</span>
                  </span>
                ),
                description:
                  option.deliveryDaysMin === option.deliveryDaysMax
                    ? t("delivery.days", { count: option.deliveryDaysMax })
                    : t("delivery.daysRange", { min: option.deliveryDaysMin, max: option.deliveryDaysMax }),
              }))}
            />
          )}
        </Section>

        <Section step={5} title={t("note.title")}>
          <Field label={t("note.label")} optionalLabel={optional} hint={t("note.hint", { max: CUSTOMER_NOTE_MAX })} error={errorFor("customerNote")}>
            <Textarea
              name="customerNote"
              rows={3}
              value={values.customerNote}
              onChange={(event) => update({ customerNote: event.target.value })}
              maxLength={CUSTOMER_NOTE_MAX}
            />
          </Field>
        </Section>
      </div>

      <aside aria-labelledby="checkout-summary-heading" className="lg:sticky lg:top-24 lg:self-start">
        <div className="flex flex-col gap-6 rounded-xl border border-border bg-surface p-6 shadow-xs">
          <CheckoutSummary quote={quote} updating={quoting} showVatNotConfirmed={vatNotConfirmed} headingId="checkout-summary-heading" />

          {quote.hasUnavailable ? (
            <Alert
              tone="warning"
              title={t("unavailable.title")}
              action={
                <Link href={SHOP_ROUTES.cart} className="rounded-xs font-medium text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover">
                  {t("unavailable.action")}
                </Link>
              }
            >
              {t("unavailable.text")}
            </Alert>
          ) : null}

          <Checkbox
            name="termsAccepted"
            required
            checked={values.termsAccepted}
            onChange={(event) => update({ termsAccepted: event.target.checked })}
            error={errorFor("termsAccepted")}
            label={t.rich("terms.label", {
              terms: (chunks) => (
                <Link href={SHOP_ROUTES.legal.terms} target="_blank" className="rounded-xs text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover">
                  {chunks}
                  <span className="sr-only"> ({tCommon("a11y.newWindow")})</span>
                </Link>
              ),
              withdrawal: (chunks) => (
                <Link href={SHOP_ROUTES.legal.withdrawal} target="_blank" className="rounded-xs text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover">
                  {chunks}
                  <span className="sr-only"> ({tCommon("a11y.newWindow")})</span>
                </Link>
              ),
            })}
          />

          <Checkbox
            name="marketingConsent"
            checked={values.marketingConsent === true}
            onChange={(event) => update({ marketingConsent: event.target.checked })}
            label={t("marketingConsent.label")}
            description={t("marketingConsent.description")}
          />

          <FormMessage>{formError}</FormMessage>

          <div className="flex flex-col gap-3">
            <Button
              type="submit"
              size="lg"
              fullWidth
              loading={submitting}
              loadingLabel={t("submitting")}
              disabled={blocked || quoting}
              aria-describedby="checkout-submit-note"
              className="h-auto min-h-12 py-3 whitespace-normal"
            >
              {t("submit")}
            </Button>
            <p id="checkout-submit-note" className="flex items-start gap-2 text-sm text-muted-foreground">
              <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span>
                {paymentAvailable
                  ? t.rich("paymentNote", {
                      privacy: (chunks) => (
                        <Link href={SHOP_ROUTES.legal.privacy} target="_blank" className="rounded-xs text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover">
                          {chunks}
                          <span className="sr-only"> ({tCommon("a11y.newWindow")})</span>
                        </Link>
                      ),
                    })
                  : t("paymentUnavailable.short")}
              </span>
            </p>
          </div>
        </div>
      </aside>
    </form>
  );
}
