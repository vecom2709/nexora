"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ActionMessage, Alert, Button, Checkbox, Field, Input, Select, controlClasses } from "@/components/ui";
import { useAdminTranslations } from "@/i18n/admin-client";
import type { ActionResult } from "@/lib/ui/action";
import { cn } from "@/lib/ui/cn";
import { useControlAction, useControlErrorText, type ControlAction } from "./action-button";
import { BANK_UPLOAD_MAX_BYTES } from "./bank-limits";


export type BankImportResult = {
  rows: number;
  inserted: number;
  duplicates: number;
  matched: number;
  errorCount: number;
  errors: { line: number; message: string }[];
  closingBalanceCents: number | null;
  /** Konto, dem der Import zugeordnet wurde. */
  accountIban: string | null;
  /** Hinweise aus importStatement, z. B. "period_overlaps_other_account". */
  warnings: string[];
};

/** Bekannte Hinweise aus importStatement (Schluessel unter bank.import.warnings). */
export const BANK_IMPORT_WARNINGS = ["unassigned_imports_exist", "period_overlaps_other_account"] as const;

/** Ergebnis eines erfolgreichen Imports inkl. Zeilenfehlern und Hinweisen. */
export function BankImportReport({ data }: { data: BankImportResult }) {
  const t = useAdminTranslations("bank");
  const warnings = data.warnings ?? [];
  const known = new Set<string>(BANK_IMPORT_WARNINGS);
  return (
    <Alert tone={data.errorCount > 0 || warnings.length > 0 ? "warning" : "success"} live title={t("import.done")}>
      <p>{t("import.summary", { rows: data.rows, inserted: data.inserted, duplicates: data.duplicates, matched: data.matched })}</p>
      {data.accountIban ? <p className="mt-1">{t("import.account", { iban: data.accountIban })}</p> : null}
      {warnings.length > 0 ? (
        <>
          <p className="mt-2">{t("import.warningsTitle")}</p>
          <ul className="mt-1 list-disc pl-5 text-sm">
            {warnings.map((w) => (
              <li key={w}>{known.has(w) ? t(`import.warnings.${w}`) : t("import.warningUnknown", { code: w })}</li>
            ))}
          </ul>
        </>
      ) : null}
      {data.errorCount > 0 ? (
        <>
          <p className="mt-2">{t("import.rowErrors", { count: data.errorCount })}</p>
          <ul className="mt-1 list-disc pl-5 text-sm">
            {data.errors.slice(0, 10).map((e) => (
              <li key={`${e.line}-${e.message}`}>{t("import.rowError", { line: e.line, message: e.message })}</li>
            ))}
          </ul>
        </>
      ) : null}
    </Alert>
  );
}

const MAPPING_FIELDS = ["bookingDate", "valueDate", "amount", "credit", "debit", "creditDebitIndicator", "description", "counterparty", "reference", "balance"] as const;

/** Kontoauszug hochladen (CSV mit optionaler Spaltenzuordnung oder CAMT.053). */
export function BankImportForm({ url }: { url: string }) {
  const t = useAdminTranslations("bank");
  const errorText = useControlErrorText();
  const router = useRouter();
  const [format, setFormat] = useState<"csv" | "camt053">("csv");
  const [result, setResult] = useState<ActionResult<BankImportResult> | null>(null);
  const [pending, setPending] = useState(false);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get("file");
    if (!(file instanceof File) || file.size === 0) {
      setResult({ ok: false, code: "file_missing" });
      return;
    }
    if (file.size > BANK_UPLOAD_MAX_BYTES) {
      setResult({ ok: false, code: "file_too_large" });
      return;
    }
    setPending(true);
    setResult(null);
    try {
      const response = await fetch(url, { method: "POST", body: data, credentials: "same-origin", headers: { Accept: "application/json" } });
      const body: unknown = await response.json().catch(() => null);
      if (typeof body === "object" && body !== null && "ok" in body) {
        const parsed = body as ActionResult<BankImportResult>;
        setResult(parsed);
        if (parsed.ok) {
          form.reset();
          router.refresh();
        }
      } else {
        setResult({ ok: false, code: response.status === 413 ? "file_too_large" : response.status === 401 ? "unauthenticated" : "internal" });
      }
    } catch {
      setResult({ ok: false, code: "network" });
    } finally {
      setPending(false);
    }
  };

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
      <div className="grid grid-cols-1 gap-x-5 gap-y-4 md:grid-cols-2">
        <Field label={t("import.file")} hint={t("import.fileHint")}>
          <input
            type="file"
            name="file"
            accept=".csv,.txt,.xml,text/csv,application/xml,text/xml"
            className={cn(controlClasses, "h-auto py-2 file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1 file:text-sm")}
          />
        </Field>
        <Field label={t("import.format")}>
          <Select
            name="format"
            value={format}
            onChange={(e) => setFormat(e.target.value === "camt053" ? "camt053" : "csv")}
            options={[
              { value: "csv", label: t("import.formatCsv") },
              { value: "camt053", label: t("import.formatCamt") },
            ]}
          />
        </Field>
        <Field label={t("import.accountIban")} hint={t("import.accountIbanHint")}>
          <Input name="accountIban" autoComplete="off" spellCheck={false} maxLength={40} />
        </Field>
      </div>
      {format === "csv" ? (
        <details className="rounded-lg border border-border p-4">
          <summary className="cursor-pointer text-sm font-medium text-foreground">{t("import.mappingTitle")}</summary>
          <p className="mt-2 text-sm text-muted-foreground">{t("import.mappingHint")}</p>
          <div className="mt-4 grid grid-cols-1 gap-x-5 gap-y-4 md:grid-cols-3">
            {MAPPING_FIELDS.map((field) => (
              <Field key={field} label={t(`import.fields.${field}`)}>
                <Input name={`map_${field}`} autoComplete="off" maxLength={200} />
              </Field>
            ))}
            <Field label={t("import.delimiter")}>
              <Select
                name="map__delimiter"
                defaultValue=""
                options={[
                  { value: "", label: t("import.auto") },
                  { value: ";", label: ";" },
                  { value: ",", label: "," },
                  { value: "\t", label: "Tab" },
                  { value: "|", label: "|" },
                ]}
              />
            </Field>
            <Field label={t("import.dateFormat")}>
              <Select
                name="map__dateFormat"
                defaultValue=""
                options={[
                  { value: "", label: t("import.dateDmy") },
                  { value: "ymd", label: t("import.dateYmd") },
                  { value: "mdy", label: t("import.dateMdy") },
                ]}
              />
            </Field>
            <Field label={t("import.decimal")}>
              <Select
                name="map__decimal"
                defaultValue=""
                options={[
                  { value: "", label: t("import.auto") },
                  { value: ",", label: t("import.decimalComma") },
                  { value: ".", label: t("import.decimalDot") },
                ]}
              />
            </Field>
          </div>
        </details>
      ) : null}
      <div>
        <Button type="submit" variant="primary" loading={pending}>
          {t("import.submit")}
        </Button>
      </div>
      {result && result.ok ? (
        <BankImportReport data={result.data} />
      ) : (
        <ActionMessage result={result} translate={errorText} />
      )}
    </form>
  );
}

/** Manueller Abgleich einer Kontobewegung: Art und (bei Gutschriften) Stripe-Auszahlung waehlen. */
export function MatchForm({
  action,
  transactionId,
  credit,
  payouts,
}: {
  action: ControlAction;
  transactionId: string;
  credit: boolean;
  payouts: { id: string; label: string }[];
}) {
  const t = useAdminTranslations("bank");
  const errorText = useControlErrorText();
  const { state, formAction, onSubmit, pending } = useControlAction(action);
  const [kind, setKind] = useState(credit && payouts.length > 0 ? "payout" : "other");
  const kinds = (credit ? ["payout", "other"] : ["expense", "tax_payment", "supplier", "other"]) as string[];
  return (
    <form action={formAction} onSubmit={onSubmit} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="id" value={transactionId} />
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        <span>{t("match.kind")}</span>
        <select name="kind" value={kind} onChange={(e) => setKind(e.target.value)} className={cn(controlClasses, "h-9 w-auto min-w-36 text-sm")}>
          {kinds.map((k) => (
            <option key={k} value={k} disabled={k === "payout" && payouts.length === 0}>
              {t(`match.kinds.${k}`)}
            </option>
          ))}
        </select>
      </label>
      {kind === "payout" ? (
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          <span>{t("match.payout")}</span>
          <select name="payoutId" required className={cn(controlClasses, "h-9 w-auto min-w-48 text-sm")}>
            {payouts.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {kind === "payout" ? (
        <Checkbox name="confirmAmountMismatch" value="on" label={t("match.confirmAmountMismatch")} description={t("match.confirmAmountMismatchHint")} className="basis-full" />
      ) : null}
      <Button type="submit" size="sm" variant="secondary" loading={pending}>
        {t("match.submit")}
      </Button>
      <ActionMessage result={state} success={t("match.done")} translate={errorText} className="basis-full" />
    </form>
  );
}
