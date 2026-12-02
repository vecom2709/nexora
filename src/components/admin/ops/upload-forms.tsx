"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ActionMessage, Alert, Button, Field, Select, controlClasses, type SelectOption } from "@/components/ui";
import type { ActionResult } from "@/lib/ui/action";
import { cn } from "@/lib/ui/cn";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { opsErrorMessage } from "./error-text";
import { formatBytes, formatNumber } from "./format";
import { FEED_UPLOAD_MAX_BYTES, TRACKING_UPLOAD_MAX_BYTES } from "./upload-limits";

/** Ergebnis des einmaligen Feed-Imports (Antwort der Upload-Route). */
export type FeedUploadResult = {
  runId: string;
  status: "running" | "succeeded" | "failed" | null;
  stats: { read: number; updated: number; created: number; skipped: number; deactivated: number; errorCount: number } | null;
};

/** Ergebnis des Tracking-Imports (Antwort der Upload-Route, gekuerzt). */
export type TrackingUploadResult = {
  rows: number;
  created: number;
  duplicates: number;
  errors: { line: number; message: string }[];
  errorCount: number;
  shipments: { line: number; purchaseOrderId: string; purchaseOrderNumber: string }[];
};

/**
 * Sendet ein Formular mit Datei an einen Route Handler der Verwaltung (multipart, gleiche Herkunft).
 * Die Groesse wird hier nur vorab geprueft - massgeblich ist die Pruefung auf dem Server.
 */
function useUpload<T>(url: string, maxBytes: number) {
  const router = useRouter();
  const [result, setResult] = useState<ActionResult<T> | null>(null);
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
    if (file.size > maxBytes) {
      setResult({ ok: false, code: "file_too_large", message: `Höchstens ${formatBytes(maxBytes)}.` });
      return;
    }
    setPending(true);
    setResult(null);
    try {
      const response = await fetch(url, { method: "POST", body: data, credentials: "same-origin", headers: { Accept: "application/json" } });
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      if (typeof body === "object" && body !== null && "ok" in body) {
        const parsed = body as ActionResult<T>;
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

  return { result, pending, onSubmit };
}

const fileInputClasses = cn(
  controlClasses,
  "h-11 cursor-pointer px-0 py-0 file:mr-3 file:h-full file:cursor-pointer file:border-0 file:border-r file:border-border file:bg-muted file:px-3.5 file:text-sm file:font-medium file:text-foreground",
);

/** Einmaliger Import einer Feed-Datei (CSV/XML) mit der gespeicherten Zuordnung. */
export function FeedUploadForm({ supplierId, format, hasMapping }: { supplierId: string; format: "csv" | "xml"; hasMapping: boolean }) {
  const { result, pending, onSubmit } = useUpload<FeedUploadResult>(`${ADMIN_ROUTES.suppliers}/${supplierId}/import`, FEED_UPLOAD_MAX_BYTES);
  const done = result?.ok ? result.data : null;

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-start">
        <Field
          label={format === "csv" ? "CSV-Datei" : "XML-Datei"}
          required
          hint={`Höchstens ${formatBytes(FEED_UPLOAD_MAX_BYTES)}. Die Datei wird mit der gespeicherten Zuordnung verarbeitet und nicht aufbewahrt.`}
        >
          <input
            type="file"
            name="file"
            accept={format === "csv" ? ".csv,.txt,text/csv,text/plain" : ".xml,text/xml,application/xml"}
            className={fileInputClasses}
            disabled={!hasMapping || pending}
          />
        </Field>
        <div className="md:pt-7">
          <Button type="submit" variant="secondary" loading={pending} loadingLabel="Datei wird importiert …" disabled={!hasMapping}>
            Datei importieren
          </Button>
        </div>
      </div>
      {!hasMapping ? <p className="text-sm text-muted-foreground">Speichern Sie zuerst die Feldzuordnung – ohne sie kann die Datei nicht gelesen werden.</p> : null}
      {result && !result.ok ? <ActionMessage result={result} translate={opsErrorMessage} /> : null}
      {done ? (
        <Alert tone={done.status === "failed" ? "danger" : "success"} live title={done.status === "failed" ? "Der Import ist fehlgeschlagen" : "Datei importiert"}>
          {done.stats ? (
            <p>
              {formatNumber(done.stats.read)} gelesen, {formatNumber(done.stats.updated)} aktualisiert, {formatNumber(done.stats.created)} neu angelegt,{" "}
              {formatNumber(done.stats.skipped)} übersprungen, {formatNumber(done.stats.deactivated)} auf Bestand 0 gesetzt
              {done.stats.errorCount > 0 ? `, ${formatNumber(done.stats.errorCount)} Fehler` : ""}. Einzelheiten stehen im Verlauf der Abgleiche.
            </p>
          ) : (
            <p>Einzelheiten stehen im Verlauf der Abgleiche.</p>
          )}
        </Alert>
      ) : null}
    </form>
  );
}

/** Sendungsdaten eines Lieferanten aus einer CSV-Datei uebernehmen. */
export function TrackingImportForm({ suppliers, defaultSupplierId }: { suppliers: SelectOption[]; defaultSupplierId?: string }) {
  const { result, pending, onSubmit } = useUpload<TrackingUploadResult>(`${ADMIN_ROUTES.purchaseOrders}/tracking-import`, TRACKING_UPLOAD_MAX_BYTES);
  const report = result?.ok ? result.data : null;
  const fieldErrors = result && !result.ok ? result.fieldErrors : undefined;

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-start">
        <Field label="Lieferant" required error={fieldErrors?.supplierId}>
          <Select name="supplierId" options={suppliers} placeholder="Bitte wählen" defaultValue={defaultSupplierId ?? ""} disabled={pending} />
        </Field>
        <Field label="CSV-Datei" required hint={`Höchstens ${formatBytes(TRACKING_UPLOAD_MAX_BYTES)}.`}>
          <input type="file" name="file" accept=".csv,.txt,text/csv,text/plain" className={fileInputClasses} disabled={pending} />
        </Field>
        <div className="md:pt-7">
          <Button type="submit" variant="secondary" loading={pending} loadingLabel="Datei wird verarbeitet …">
            Sendungen importieren
          </Button>
        </div>
      </div>
      {result && !result.ok ? <ActionMessage result={result} translate={opsErrorMessage} /> : null}
      {report ? (
        <Alert tone={report.errorCount > 0 ? "warning" : "success"} live title={`${formatNumber(report.created)} ${report.created === 1 ? "Sendung" : "Sendungen"} erfasst`}>
          <p>
            {formatNumber(report.rows)} {report.rows === 1 ? "Zeile" : "Zeilen"} gelesen, {formatNumber(report.duplicates)} bereits vorhanden,{" "}
            {formatNumber(report.errorCount)} mit Fehler.
          </p>
          {report.shipments.length > 0 ? (
            <p className="mt-2">
              Erfasst für:{" "}
              {report.shipments.map((shipment, index) => (
                <span key={`${shipment.line}-${shipment.purchaseOrderId}`}>
                  {index > 0 ? ", " : ""}
                  <Link href={`${ADMIN_ROUTES.purchaseOrders}/${shipment.purchaseOrderId}`} className="font-medium underline underline-offset-4">
                    {shipment.purchaseOrderNumber}
                  </Link>
                </span>
              ))}
            </p>
          ) : null}
          {report.errors.length > 0 ? (
            <ul className="mt-2 list-disc pl-5">
              {report.errors.map((error, index) => (
                <li key={index}>
                  Zeile {error.line}: {error.message}
                </li>
              ))}
            </ul>
          ) : null}
          {report.errorCount > report.errors.length ? (
            <p className="mt-2">Weitere {formatNumber(report.errorCount - report.errors.length)} Fehler werden nicht angezeigt.</p>
          ) : null}
        </Alert>
      ) : null}
    </form>
  );
}
