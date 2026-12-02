import type { Metadata } from "next";
import Link from "next/link";
import { FileArchive, FileText } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { DOCUMENT_TYPE_LABELS, countryLabel, formatDay, labelOf, lastDayOfMonth, queryString, romeIsoDate, todayIso } from "@/components/admin/finance/format";
import { DOCUMENT_TYPES, SDI_STATUSES, invoiceFiltersFrom } from "@/components/admin/finance/invoice-filters";
import { NoAccess, pageAccess } from "@/components/admin/finance/access";
import { first, pageParam, type SearchParams } from "@/components/admin/finance/params";
import { Amount, DownloadLink, FilterBar, HelpDetails } from "@/components/admin/finance/parts";
import { Alert } from "@/components/ui/alert";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/layout";
import { Pagination } from "@/components/ui/navigation";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { pageCountOf } from "@/lib/ui/pagination";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { statusMeta } from "@/lib/ui/status";
import { listInvoices } from "@/server/accounting";

export const metadata: Metadata = { title: "Rechnungen" };
export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;
const BASE = ADMIN_ROUTES.invoices;

const EXPORT_NOTICES: Record<string, { tone: "info" | "warning" | "danger"; text: string }> = {
  empty: { tone: "info", text: "Im gewählten Zeitraum gibt es keine offenen FatturaPA-Dateien. Es wurde nichts exportiert." },
  invalid: { tone: "warning", text: "Bitte geben Sie für den Sammel-Export einen gültigen Zeitraum an (Startdatum nicht nach dem Enddatum)." },
  failed: { tone: "danger", text: "Der Sammel-Export ist fehlgeschlagen; es wurde kein Archiv ausgeliefert. Sollten einzelne Dokumente des Zeitraums bereits als „Exportiert“ markiert sein, laden Sie deren XML bitte einzeln über die Detailseite herunter.",
  },
};

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const access = await pageAccess("invoices.read");
  if (!access.ok) return <NoAccess />;
  const canWrite = access.can("invoices.write");
  const params = await searchParams;
  const { view, filter, invalidPeriod } = invoiceFiltersFrom(params);
  const page = pageParam(params);

  const [result, pending] = await Promise.all([
    listInvoices(filter, { page, pageSize: PAGE_SIZE }),
    listInvoices({ sdiStatus: "pending" }, { page: 1, pageSize: 1 }),
  ]);
  const pageCount = pageCountOf(result.total, PAGE_SIZE);
  const filterQuery = { type: view.type, sdi: view.sdi, from: view.from, to: view.to, q: view.q };
  const hasFilter = Object.values(filterQuery).some((value) => value !== undefined);
  const exportNotice = EXPORT_NOTICES[first(params, "export") ?? ""];

  // Vorbelegung des Sammel-Exports: laufender Monat (Geschaeftstag in italienischer Zeit).
  const today = todayIso();
  const monthStart = `${today.slice(0, 8)}01`;
  const monthEnd = lastDayOfMonth(Number(today.slice(0, 4)), Number(today.slice(5, 7)));

  return (
    <>
      <AdminPageHeader
        title="Rechnungen"
        description="Alle ausgestellten Verkaufsdokumente: Rechnungen, Gutschriften und Zahlungsbelege – mit PDF, FatturaPA-XML und SdI-Status."
        actions={<DownloadLink href={`${BASE}/export/csv${queryString(filterQuery)}`}>CSV-Export</DownloadLink>}
      />

      {exportNotice ? (
        <Alert tone={exportNotice.tone} className="mb-6">
          {exportNotice.text}
        </Alert>
      ) : null}

      {pending.total > 0 ? (
        <Alert
          tone="warning"
          className="mb-6"
          title={pending.total === 1 ? "1 elektronische Rechnung wartet auf die Übermittlung an das SdI" : `${pending.total} elektronische Rechnungen warten auf die Übermittlung an das SdI`}
          action={
            <Link href={`${BASE}${queryString({ sdi: "pending" })}`} className="text-sm font-medium text-foreground underline underline-offset-4">
              Offene Dokumente anzeigen
            </Link>
          }
        >
          Elektronische Rechnungen sind in der Regel innerhalb von 12 Tagen nach dem Umsatz an das Sistema di Interscambio zu übermitteln. Die
          Übermittlung erfolgt außerhalb dieses Shops – siehe „So funktioniert die Übermittlung“.
        </Alert>
      ) : null}

      <div className="mb-6 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <HelpDetails summary="So funktioniert die Übermittlung an das SdI">
          <p>
            Der Shop erzeugt für jede Rechnung und Gutschrift, die an das Sistema di Interscambio (SdI) gehört, eine FatturaPA-Datei (XML, Format
            FPR12). <strong>Die Übermittlung selbst erledigt der Shop nicht</strong> – es ist kein kostenpflichtiger Dienst und keine Schnittstelle
            zum SdI angebunden.
          </p>
          <ol className="flex list-decimal flex-col gap-2 pl-5">
            <li>
              <strong>XML herunterladen:</strong> einzeln auf der Detailseite oder gesammelt als ZIP über den Sammel-Export. Der Sammel-Export
              markiert die enthaltenen Dokumente als „Exportiert“.
            </li>
            <li>
              <strong>Hochladen:</strong> im Portal „Fatture e Corrispettivi“ der Agenzia delle Entrate (Bereich Fatturazione elettronica → Datei
              übermitteln; das Portal nimmt einzelne XML-Dateien und ZIP-Archive an) – oder die Dateien an Ihren Intermediär bzw. Steuerberater
              weitergeben.
            </li>
            <li>
              <strong>Ergebnis erfassen:</strong> Sobald das Portal die Quittung zeigt, auf der Detailseite „Gesendet“, „Zugestellt“ oder
              „Abgelehnt“ samt SdI-Kennung eintragen.
            </li>
            <li>
              <strong>Bei Ablehnung:</strong> Ursache beheben (meist Stammdaten), XML neu erzeugen und erneut hochladen. Eine vom SdI abgelehnte
              Rechnung gilt als nicht ausgestellt; Nummer und Datum bleiben erhalten.
            </li>
          </ol>
          <p>
            Zahlungsbelege für Privatkunden (Fernverkauf ohne Rechnungspflicht) gehen nicht an das SdI; sie erscheinen im Corrispettivi-Register
            unter „Auswertungen“. Fristen und Einzelfälle bitte mit der Steuerberatung abstimmen – das FatturaPA-XML dieses Shops wurde nicht gegen
            das offizielle Prüfschema der Agenzia delle Entrate validiert.
          </p>
        </HelpDetails>

        <section aria-labelledby="bulk-export-title" className="rounded-xl border border-border bg-surface p-5 shadow-xs">
          <div className="flex items-start gap-3">
            <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
              <FileArchive className="size-5" />
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <h2 id="bulk-export-title" className="text-sm font-semibold text-foreground">
                {canWrite ? "Sammel-Export offener FatturaPA-Dateien" : "FatturaPA-Archiv des Zeitraums"}
              </h2>
              <p className="text-sm text-muted-foreground">
                {canWrite
                  ? "Lädt alle noch nicht exportierten XML-Dateien des Zeitraums (nach Ausstellungsdatum) als ZIP herunter und markiert sie danach als „Exportiert“. Nach dem Download die Seite neu laden, um den neuen Status zu sehen."
                  : "Lädt alle XML-Dateien des Zeitraums (nach Ausstellungsdatum) als ZIP herunter – nur lesend, der SdI-Status bleibt unverändert."}
              </p>
              <p className="text-xs font-medium text-warning">SdI: Vorbereitungsmodus – der Shop übermittelt nichts an das Sistema di Interscambio.</p>
            </div>
          </div>
          <form method="post" action={`${BASE}/export/zip`} className="mt-4 flex flex-wrap items-end gap-4">
            <Field label="Von" required className="w-full sm:w-44">
              <Input type="date" name="from" defaultValue={monthStart} max={today} />
            </Field>
            <Field label="Bis" required className="w-full sm:w-44">
              <Input type="date" name="to" defaultValue={monthEnd} />
            </Field>
            <button type="submit" className={buttonVariants({ variant: "secondary" })}>
              ZIP herunterladen
            </button>
          </form>
        </section>
      </div>

      <FilterBar action={BASE} label="Dokumente filtern" resetHref={hasFilter ? BASE : undefined}>
        <Field label="Suche" hint="Nummer, Kunde, Firma oder E-Mail">
          <Input type="search" name="q" defaultValue={view.q ?? ""} maxLength={100} />
        </Field>
        <Field label="Typ">
          <Select
            name="type"
            defaultValue={view.type ?? ""}
            placeholder="Alle Typen"
            options={DOCUMENT_TYPES.map((value) => ({ value, label: labelOf(DOCUMENT_TYPE_LABELS, value) }))}
          />
        </Field>
        <Field label="SdI-Status">
          <Select
            name="sdi"
            defaultValue={view.sdi ?? ""}
            placeholder="Alle Status"
            options={SDI_STATUSES.map((value) => ({ value, label: statusMeta("sdi", value).label }))}
          />
        </Field>
        <Field label="Ausgestellt von">
          <Input type="date" name="from" defaultValue={view.from ?? ""} />
        </Field>
        <Field label="Ausgestellt bis">
          <Input type="date" name="to" defaultValue={view.to ?? ""} />
        </Field>
      </FilterBar>

      {invalidPeriod ? (
        <Alert tone="warning" className="mb-6">
          Das Startdatum liegt nach dem Enddatum – der Zeitraum wurde nicht angewendet.
        </Alert>
      ) : null}

      {result.total === 0 ? (
        <EmptyState
          icon={<FileText />}
          title={hasFilter ? "Keine Dokumente für diese Filter" : "Noch keine Dokumente"}
          description={
            hasFilter
              ? "Ändern Sie die Filter oder setzen Sie sie zurück."
              : "Rechnungen und Zahlungsbelege entstehen automatisch, sobald eine Bestellung bezahlt ist; Gutschriften bei einer Erstattung."
          }
          action={
            hasFilter ? (
              <Link href={BASE} className={buttonVariants({ variant: "outline", size: "sm" })}>
                Filter zurücksetzen
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          <p className="mb-3 text-sm text-muted-foreground" aria-live="polite">
            {result.total === 1 ? "1 Dokument" : `${result.total} Dokumente`}
            {pageCount > 1 ? ` · Seite ${Math.min(page, pageCount)} von ${pageCount}` : ""}
          </p>
          <Table label="Dokumente">
            <TableHeader>
              <TableRow>
                <TableHead>Nummer</TableHead>
                <TableHead>Typ</TableHead>
                <TableHead>Datum</TableHead>
                <TableHead>Kunde</TableHead>
                <TableHead>Land</TableHead>
                <TableHead align="right">Netto</TableHead>
                <TableHead align="right">Steuer</TableHead>
                <TableHead align="right">Gesamt</TableHead>
                <TableHead>SdI</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="py-10 text-center text-muted-foreground">
                    Auf dieser Seite gibt es keine Einträge mehr.
                  </TableCell>
                </TableRow>
              ) : null}
              {result.items.map((invoice) => (
                <TableRow key={invoice.id}>
                  <TableCell className="font-medium whitespace-nowrap">
                    <Link href={`${BASE}/${invoice.id}`} className="rounded-xs text-accent underline-offset-4 hover:underline">
                      {invoice.fullNumber}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Badge tone={invoice.type === "credit_note" ? "warning" : invoice.type === "invoice" ? "accent" : "neutral"}>
                      {labelOf(DOCUMENT_TYPE_LABELS, invoice.type)}
                    </Badge>
                  </TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">{formatDay(romeIsoDate(invoice.issuedAt))}</TableCell>
                  <TableCell className="max-w-64">
                    <span className="block truncate">{invoice.customer.company || invoice.customer.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{invoice.customer.email}</span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{countryLabel(invoice.customer.address.country)}</TableCell>
                  <TableCell align="right">
                    <Amount cents={invoice.netCents} />
                  </TableCell>
                  <TableCell align="right">
                    <Amount cents={invoice.taxCents} />
                  </TableCell>
                  <TableCell align="right">
                    <Amount cents={invoice.totalCents} emphasize />
                  </TableCell>
                  <TableCell>
                    <StatusBadge kind="sdi" status={invoice.sdiStatus} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pagination className="mt-6" page={page} pageCount={pageCount} hrefFor={(p) => `${BASE}${queryString({ ...filterQuery, page: p > 1 ? p : undefined })}`} />
        </>
      )}
    </>
  );
}
