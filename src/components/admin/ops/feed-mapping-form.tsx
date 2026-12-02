"use client";

import { useRef, useState, useTransition } from "react";
import { saveFeedMappingAction, testFeedAction } from "@/app/admin/(panel)/suppliers/actions";
import {
  ActionMessage,
  Alert,
  Badge,
  Button,
  Checkbox,
  Field,
  Input,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui";
import { fieldError, type ActionResult } from "@/lib/ui/action";
import { formatMoney } from "@/lib/money";
import { useOpsAction } from "./action-form";
import { opsErrorMessage } from "./error-text";
import { DELIMITER_OPTIONS, MAPPING_FIELDS, suggestMapping, type DelimiterChoice, type MappingFieldName, type MappingFormValues } from "./feed-mapping";
import type { FeedPreview } from "./feed-preview";

const RAW_PREVIEW_COLUMNS = 8;

function Step({ number, title, description, children }: { number: number; title: string; description?: string; children: React.ReactNode }) {
  return (
    <li className="flex flex-col gap-4 border-t border-border pt-6 first:border-t-0 first:pt-0">
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold text-accent tabular-nums">
          {number}
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="text-sm font-semibold text-foreground">
            <span className="sr-only">Schritt {number}: </span>
            {title}
          </h3>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </div>
      </div>
      <div className="sm:pl-10">{children}</div>
    </li>
  );
}

function PreviewTable({ preview }: { preview: FeedPreview }) {
  const mapped = preview.rows.some((row) => row.item !== null);
  if (preview.rows.length === 0) return <p className="text-sm text-muted-foreground">Der Feed enthält keine Zeilen.</p>;

  if (mapped) {
    return (
      <Table label="Vorschau der zugeordneten Artikel">
        <TableHeader>
          <TableRow>
            <TableHead>Zeile</TableHead>
            <TableHead>Artikelnummer</TableHead>
            <TableHead>Bezeichnung</TableHead>
            <TableHead align="right">Einkaufspreis</TableHead>
            <TableHead align="right">Bestand</TableHead>
            <TableHead>EAN</TableHead>
            <TableHead>Marke</TableHead>
            <TableHead>Kategorie</TableHead>
            <TableHead>Ergebnis</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {preview.rows.map((row) => (
            <TableRow key={row.line}>
              <TableCell className="tabular-nums">{row.line}</TableCell>
              <TableCell className="font-mono text-xs">{row.item?.supplierSku ?? "–"}</TableCell>
              <TableCell className="max-w-64 truncate">{row.item?.name ?? "–"}</TableCell>
              <TableCell align="right" className="tabular-nums">
                {row.item?.costCents != null ? formatMoney(row.item.costCents, "de") : "–"}
              </TableCell>
              <TableCell align="right" className="tabular-nums">
                {row.item?.stock ?? "–"}
              </TableCell>
              <TableCell className="font-mono text-xs">{row.item?.ean ?? "–"}</TableCell>
              <TableCell>{row.item?.brand ?? "–"}</TableCell>
              <TableCell className="max-w-48 truncate">{row.item?.category ?? "–"}</TableCell>
              <TableCell>{row.error ? <span className="text-danger">{row.error}</span> : <Badge tone="success">In Ordnung</Badge>}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    );
  }

  const columns = preview.columns.slice(0, RAW_PREVIEW_COLUMNS);
  return (
    <>
      <Table label="Vorschau der Rohdaten">
        <TableHeader>
          <TableRow>
            <TableHead>Zeile</TableHead>
            {columns.map((column) => (
              <TableHead key={column} className="normal-case">
                {column}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {preview.rows.map((row) => (
            <TableRow key={row.line}>
              <TableCell className="tabular-nums">{row.line}</TableCell>
              {columns.map((column) => (
                <TableCell key={column} className="max-w-56 truncate">
                  {row.raw[column] ?? ""}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {preview.columns.length > columns.length ? (
        <p className="mt-2 text-sm text-muted-foreground">
          Angezeigt werden die ersten {columns.length} von {preview.columns.length} Spalten. Alle Spalten stehen in der Zuordnung zur Auswahl.
        </p>
      ) : null}
    </>
  );
}

export type FeedMappingFormProps = {
  supplierId: string;
  format: "csv" | "xml";
  initial: MappingFormValues;
  hasFeedUrl: boolean;
  hasCredentials: boolean;
  hasSavedMapping: boolean;
};

/**
 * Gefuehrte Feed-Zuordnung: (1) Quelle pruefen, (2) Spalten den Feldern zuordnen, (3) Preisbildung und neue Artikel.
 * "Feed testen" schreibt nichts; erst "Zuordnung speichern" aendert den Lieferanten.
 */
export function FeedMappingForm({ supplierId, format, initial, hasFeedUrl, hasCredentials, hasSavedMapping }: FeedMappingFormProps) {
  const { state, formAction, onSubmit, pending } = useOpsAction(saveFeedMappingAction);
  const formRef = useRef<HTMLFormElement | null>(null);
  const [values, setValues] = useState<MappingFormValues>(initial);
  const [test, setTest] = useState<ActionResult<FeedPreview> | null>(null);
  const [testing, startTest] = useTransition();
  const [suggested, setSuggested] = useState<MappingFieldName[]>([]);

  const preview = test?.ok ? test.data : null;
  const columns = preview?.columns ?? [];
  const set = <K extends keyof MappingFormValues>(key: K, value: MappingFormValues[K]) => setValues((current) => ({ ...current, [key]: value }));
  const error = (name: string) => fieldError(state, name);

  const runTest = () => {
    if (!formRef.current) return;
    const data = new FormData(formRef.current);
    startTest(async () => {
      const result = await testFeedAction(null, data);
      setTest(result);
      if (!result.ok) return;
      if (format === "xml" && result.data.itemPath && values.itemPath === "") set("itemPath", result.data.itemPath);
      // Vorschlag nur fuer noch leere Felder - gespeicherte oder bereits gewaehlte Zuordnungen bleiben unberuehrt.
      const proposal = suggestMapping(result.data.columns);
      const filled: MappingFieldName[] = [];
      setValues((current) => {
        const next = { ...current };
        for (const field of MAPPING_FIELDS) {
          const proposed = proposal[field.name];
          if (proposed && current[field.name] === "") {
            next[field.name] = proposed;
            filled.push(field.name);
          }
        }
        return next;
      });
      setSuggested(filled);
    });
  };

  return (
    <form ref={formRef} action={formAction} onSubmit={onSubmit} noValidate>
      <input type="hidden" name="id" value={supplierId} />
      <ol className="flex flex-col gap-6">
        <Step
          number={1}
          title="Feed prüfen"
          description="Ruft den Feed ab und zeigt die erkannten Spalten und die ersten Zeilen. Es wird nichts gespeichert oder verändert."
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {format === "csv" ? (
              <Field label="Trennzeichen" error={error("delimiter")}>
                <Select name="delimiter" value={values.delimiter} onChange={(event) => set("delimiter", event.target.value as DelimiterChoice)} options={[...DELIMITER_OPTIONS]} />
              </Field>
            ) : (
              <Field
                label="Artikel-Pfad"
                error={error("itemPath")}
                hint="Pfad zum wiederholten Artikel-Knoten, z. B. catalog.products.product. Leer lassen, um ihn automatisch zu erkennen."
                optionalLabel="optional"
              >
                <Input name="itemPath" value={values.itemPath} onChange={(event) => set("itemPath", event.target.value)} maxLength={300} autoComplete="off" spellCheck={false} />
              </Field>
            )}
            <div className="flex items-end">
              <Button type="button" variant="secondary" onClick={runTest} loading={testing} loadingLabel="Feed wird abgerufen …" disabled={!hasFeedUrl}>
                Feed testen
              </Button>
            </div>
          </div>
          {!hasFeedUrl ? (
            <p className="mt-3 text-sm text-muted-foreground">
              Ohne Feed-URL ist kein Test möglich. Tragen Sie die Spaltennamen der Datei unten von Hand ein oder hinterlegen Sie die URL in den Einstellungen.
            </p>
          ) : null}
          <div className="mt-4 flex flex-col gap-4" aria-live="polite">
            {test && !test.ok ? <ActionMessage result={test} translate={opsErrorMessage} /> : null}
            {preview ? (
              <>
                <Alert tone="success" title={`${new Intl.NumberFormat("de-DE").format(preview.totalRows)} Artikel und ${preview.columns.length} Spalten erkannt`}>
                  {preview.format === "xml" && preview.itemPath ? <p>Artikel-Pfad: <span className="font-mono text-xs">{preview.itemPath}</span></p> : null}
                  {preview.usedSavedConfig ? (
                    <p>
                      Der Feed braucht die hinterlegten Zugangsdaten. Die Vorschau verwendet deshalb die <strong>gespeicherte</strong> Zuordnung – geänderte
                      Angaben erst speichern, dann erneut testen.
                    </p>
                  ) : null}
                </Alert>
                <PreviewTable preview={preview} />
              </>
            ) : null}
          </div>
        </Step>

        <Step
          number={2}
          title="Felder zuordnen"
          description={
            columns.length > 0
              ? "Wählen Sie je Feld die passende Spalte des Feeds. Nicht benötigte Felder bleiben leer."
              : "Tragen Sie je Feld den Spaltennamen des Feeds ein – oder testen Sie zuerst den Feed, dann stehen die Spalten zur Auswahl."
          }
        >
          {suggested.length > 0 ? (
            <p className="mb-4 text-sm text-info" role="status">
              {suggested.length} {suggested.length === 1 ? "Feld wurde" : "Felder wurden"} anhand der Spaltennamen vorbelegt. Bitte prüfen.
            </p>
          ) : null}
          <div className="grid grid-cols-1 gap-x-5 gap-y-4 md:grid-cols-2">
            {MAPPING_FIELDS.map((field) => {
              const value = values[field.name];
              const options = [...new Set([...(value ? [value] : []), ...columns])].map((column) => ({ value: column, label: column }));
              return (
                <Field key={field.name} label={field.label} required={field.required} hint={field.hint} error={error(field.name)}>
                  {columns.length > 0 ? (
                    <Select name={field.name} value={value} onChange={(event) => set(field.name, event.target.value)} placeholder="– nicht zuordnen –" options={options} />
                  ) : (
                    <Input name={field.name} value={value} onChange={(event) => set(field.name, event.target.value)} maxLength={200} autoComplete="off" spellCheck={false} />
                  )}
                </Field>
              );
            })}
            <Field label="Format des Einkaufspreises" error={error("costFormat")} hint="Wie der Preis in der Spalte steht.">
              <Select
                name="costFormat"
                value={values.costFormat}
                onChange={(event) => set("costFormat", event.target.value === "cents" ? "cents" : "decimal")}
                options={[
                  { value: "decimal", label: "Dezimalzahl in Euro (z. B. 12,50)" },
                  { value: "cents", label: "Ganze Cent (z. B. 1250)" },
                ]}
              />
            </Field>
          </div>
        </Step>

        <Step number={3} title="Preise und neue Artikel">
          <div className="grid grid-cols-1 gap-x-5 gap-y-4 md:grid-cols-2">
            <Field
              label="Aufschlag in %"
              error={error("markupPercent")}
              hint="Verkaufspreis = Einkaufspreis + Aufschlag, bei jedem Abgleich neu berechnet. Leer lassen, damit bestehende Verkaufspreise unverändert bleiben."
              optionalLabel="optional"
            >
              <Input name="markupPercent" value={values.markupPercent} onChange={(event) => set("markupPercent", event.target.value)} inputMode="decimal" maxLength={10} autoComplete="off" placeholder="z. B. 35" />
            </Field>
            <div className="flex items-start md:pt-7">
              <Checkbox
                name="createMissing"
                checked={values.createMissing}
                onChange={(event) => set("createMissing", event.target.checked)}
                label="Neue Artikel anlegen"
                description="Unbekannte Artikel des Feeds werden als Entwurf angelegt und erst nach Ihrer Freigabe im Shop sichtbar. Ohne diese Option werden sie übersprungen."
                error={error("createMissing")}
              />
            </div>
          </div>
        </Step>
      </ol>

      <div className="mt-6 flex flex-col gap-4 border-t border-border pt-6">
        <ActionMessage result={state} success="Zuordnung gespeichert." translate={opsErrorMessage} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" loading={pending}>
            Zuordnung speichern
          </Button>
          {hasSavedMapping ? null : <span className="text-sm text-muted-foreground">Noch keine Zuordnung gespeichert – ohne sie ist kein Abgleich möglich.</span>}
          {hasCredentials ? <span className="text-sm text-muted-foreground">Der Abruf erfolgt mit den hinterlegten Zugangsdaten.</span> : null}
        </div>
      </div>
    </form>
  );
}
