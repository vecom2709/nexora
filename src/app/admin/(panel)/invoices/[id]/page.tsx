import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import {
  DOCUMENT_TYPE_LABELS,
  REGIME_LABELS,
  TAX_TREATMENT_LABELS,
  countryLabel,
  formatDateTime,
  labelOf,
  rate,
} from "@/components/admin/finance/format";
import { InvoiceSdiPanel } from "@/components/admin/finance/invoice-actions";
import { NoAccess, pageAccess } from "@/components/admin/finance/access";
import { Amount, DownloadLink, HelpDetails, Section } from "@/components/admin/finance/parts";
import { Alert } from "@/components/ui/alert";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DataList, type DataListItem } from "@/components/ui/data-display";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { getInvoice, listInvoices, type SellerSnapshot } from "@/server/accounting";
import { markExportedAction, regenerateXmlAction, setSdiResultAction } from "../actions";

export const metadata: Metadata = { title: "Dokument" };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE = ADMIN_ROUTES.invoices;

const LOCALE_LABELS: Record<string, string> = { it: "Italienisch", de: "Deutsch", en: "Englisch", fr: "Französisch", es: "Spanisch" };

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Verkaeufer-Stammdaten liegen als JSON am Dokument; fehlende Felder werden als leer behandelt. */
function sellerOf(raw: unknown): Omit<Partial<SellerSnapshot>, "address"> & { address: Partial<SellerSnapshot["address"]> } {
  const seller = typeof raw === "object" && raw !== null ? (raw as Partial<SellerSnapshot>) : {};
  const address: Partial<SellerSnapshot["address"]> = typeof seller.address === "object" && seller.address !== null ? seller.address : {};
  return { ...seller, address };
}

function addressLines(address: { line1?: string | null; line2?: string | null; postalCode?: string | null; city?: string | null; province?: string | null; country?: string | null }): string[] {
  const cityLine = [text(address.postalCode), text(address.city), text(address.province) ? `(${text(address.province)})` : ""].filter(Boolean).join(" ");
  return [text(address.line1), text(address.line2), cityLine, address.country ? countryLabel(address.country) : ""].filter(Boolean);
}

function Lines({ lines }: { lines: string[] }) {
  if (lines.length === 0) return <>–</>;
  return (
    <span className="flex flex-col">
      {lines.map((line, index) => (
        <span key={index}>{line}</span>
      ))}
    </span>
  );
}

const orDash = (value: string | null | undefined): string => (value && value.trim() !== "" ? value : "–");

export default async function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const access = await pageAccess("invoices.read");
  if (!access.ok) return <NoAccess />;
  const canWrite = access.can("invoices.write");
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const invoice = await getInvoice(id);
  if (!invoice) notFound();

  const [related, siblings] = await Promise.all([
    invoice.relatedInvoiceId ? getInvoice(invoice.relatedInvoiceId) : Promise.resolve(null),
    invoice.orderId ? listInvoices({ orderId: invoice.orderId }, { page: 1, pageSize: 50 }) : Promise.resolve(null),
  ]);
  const otherDocuments = (siblings?.items ?? []).filter((item) => item.id !== invoice.id);

  const seller = sellerOf(invoice.seller);
  const customer = invoice.customer;
  const hasXml = invoice.fatturapaXml !== null;
  const sdiRelevant = invoice.sdiStatus !== "not_required";
  const typeLabel = labelOf(DOCUMENT_TYPE_LABELS, invoice.type);

  const documentItems: DataListItem[] = [
    { label: "Typ", value: typeLabel },
    { label: "Nummer", value: invoice.fullNumber },
    { label: "Ausgestellt am", value: formatDateTime(invoice.issuedAt) },
    { label: "Sprache des Dokuments", value: LOCALE_LABELS[invoice.locale] ?? invoice.locale },
    { label: "Steuerregime", value: labelOf(REGIME_LABELS, invoice.taxRegime) },
    { label: "Steuerbehandlung", value: labelOf(TAX_TREATMENT_LABELS, invoice.taxTreatment) },
    { label: "Land der Umsatzsteuer", value: countryLabel(invoice.taxCountry) },
    {
      label: "Bestellung",
      value: invoice.orderId ? (
        <Link href={`${ADMIN_ROUTES.orders}/${invoice.orderId}`} className="text-accent underline-offset-4 hover:underline">
          Bestellung öffnen
        </Link>
      ) : (
        "– (Bestellung nicht mehr vorhanden)"
      ),
    },
  ];
  if (related) {
    documentItems.push({
      label: "Korrigiertes Dokument",
      value: (
        <Link href={`${BASE}/${related.id}`} className="text-accent underline-offset-4 hover:underline">
          {related.fullNumber}
        </Link>
      ),
    });
  }

  const customerItems: DataListItem[] = [
    { label: "Kundentyp", value: customer.type === "b2b" ? "Geschäftskunde (B2B)" : "Privatkunde (B2C)" },
    { label: "Name", value: orDash(customer.name) },
    ...(customer.company ? [{ label: "Firma", value: customer.company }] : []),
    { label: "E-Mail", value: orDash(customer.email) },
    { label: "Anschrift", value: <Lines lines={addressLines(customer.address)} /> },
    ...(customer.vatNumber ? [{ label: "USt-IdNr. / Partita IVA", value: customer.vatNumber }] : []),
    ...(customer.codiceFiscale ? [{ label: "Codice Fiscale", value: customer.codiceFiscale }] : []),
    ...(customer.sdiCode ? [{ label: "Codice destinatario (SdI)", value: customer.sdiCode }] : []),
    ...(customer.pec ? [{ label: "PEC", value: customer.pec }] : []),
  ];

  const sellerItems: DataListItem[] = [
    { label: "Firma", value: orDash(seller.legalName) },
    { label: "Partita IVA", value: orDash(seller.vatNumber) },
    { label: "Codice Fiscale", value: orDash(seller.codiceFiscale) },
    { label: "Anschrift", value: <Lines lines={addressLines(seller.address)} /> },
    ...(text(seller.reaNumber) ? [{ label: "REA", value: text(seller.reaNumber) }] : []),
    ...(text(seller.pec) ? [{ label: "PEC", value: text(seller.pec) }] : []),
    ...(text(seller.regimeFiscale) ? [{ label: "Regime fiscale (FatturaPA)", value: text(seller.regimeFiscale) }] : []),
  ];

  const hasNatura = invoice.lines.some((line) => line.natura);

  return (
    <>
      <AdminPageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            <span>{invoice.fullNumber}</span>
            <Badge tone={invoice.type === "credit_note" ? "warning" : invoice.type === "invoice" ? "accent" : "neutral"}>{typeLabel}</Badge>
            <StatusBadge kind="sdi" status={invoice.sdiStatus} />
          </span>
        }
        description={`${typeLabel} vom ${formatDateTime(invoice.issuedAt)} für ${customer.company || customer.name}`}
        breadcrumbs={[{ label: "Rechnungen", href: BASE }, { label: invoice.fullNumber }]}
        actions={
          <>
            <a href={`${BASE}/${invoice.id}/pdf?inline=1`} target="_blank" rel="noopener" className={buttonVariants({ variant: "ghost", size: "sm" })}>
              PDF ansehen
            </a>
            <DownloadLink href={`${BASE}/${invoice.id}/pdf`}>PDF</DownloadLink>
            {hasXml ? <DownloadLink href={`${BASE}/${invoice.id}/xml`}>FatturaPA-XML</DownloadLink> : null}
          </>
        }
      />

      {sdiRelevant && !hasXml ? (
        <Alert tone="warning" className="mb-6" title="Für dieses Dokument fehlt das FatturaPA-XML">
          Bei der Ausstellung waren Unternehmens- oder Kundendaten unvollständig. Ergänzen Sie die Stammdaten und erzeugen Sie das XML unten im
          Abschnitt „Übermittlung an das SdI“.
        </Alert>
      ) : null}
      {invoice.sdiStatus === "rejected" ? (
        <Alert tone="danger" className="mb-6" title="Vom SdI abgelehnt">
          Beheben Sie die im Ablehnungsbescheid (notifica di scarto) genannte Ursache, erzeugen Sie das XML neu und laden Sie es erneut hoch.
        </Alert>
      ) : null}

      <div className="flex flex-col gap-8">
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle as="h2">Dokument</CardTitle>
            </CardHeader>
            <CardContent>
              <DataList items={documentItems} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle as="h2">Kunde</CardTitle>
            </CardHeader>
            <CardContent>
              <DataList items={customerItems} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle as="h2">Verkäufer (Stand der Ausstellung)</CardTitle>
            </CardHeader>
            <CardContent>
              <DataList items={sellerItems} />
            </CardContent>
          </Card>
        </div>

        <Section title="Positionen" description="Beträge wie auf dem Dokument ausgewiesen; Gutschriften sind positiv dargestellt und mindern den Umsatz.">
          <Table label="Positionen des Dokuments">
            <TableHeader>
              <TableRow>
                <TableHead>Beschreibung</TableHead>
                <TableHead align="right">Menge</TableHead>
                <TableHead align="right">Einzelpreis netto</TableHead>
                <TableHead align="right">Netto</TableHead>
                <TableHead align="right">Satz</TableHead>
                {hasNatura ? <TableHead>Natura</TableHead> : null}
                <TableHead align="right">Steuer</TableHead>
                <TableHead align="right">Brutto</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {invoice.lines.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={hasNatura ? 8 : 7} className="py-8 text-center text-muted-foreground">
                    Dieses Dokument hat keine Positionen.
                  </TableCell>
                </TableRow>
              ) : null}
              {invoice.lines.map((line, index) => (
                <TableRow key={index}>
                  <TableCell className="max-w-md">
                    <span className="block">{line.description}</span>
                    {line.sku ? <span className="block text-xs text-muted-foreground">Art.-Nr. {line.sku}</span> : null}
                  </TableCell>
                  <TableCell align="right" className="tabular-nums">
                    {line.quantity}
                  </TableCell>
                  <TableCell align="right">
                    <Amount cents={line.unitNetCents} />
                  </TableCell>
                  <TableCell align="right">
                    <Amount cents={line.netCents} />
                  </TableCell>
                  <TableCell align="right" className="whitespace-nowrap tabular-nums">
                    {rate(line.rateBp)}
                  </TableCell>
                  {hasNatura ? <TableCell className="whitespace-nowrap">{line.natura ?? "–"}</TableCell> : null}
                  <TableCell align="right">
                    <Amount cents={line.vatCents} />
                  </TableCell>
                  <TableCell align="right">
                    <Amount cents={line.grossCents} emphasize />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>

        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <Section title="Steuerübersicht">
            <Table label="Steuerübersicht je Satz">
              <TableHeader>
                <TableRow>
                  <TableHead>Steuersatz</TableHead>
                  <TableHead align="right">Netto</TableHead>
                  <TableHead align="right">Steuer</TableHead>
                  <TableHead align="right">Brutto</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoice.taxBreakdown.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="py-6 text-center text-muted-foreground">
                      Keine Aufschlüsselung nach Steuersätzen gespeichert.
                    </TableCell>
                  </TableRow>
                ) : null}
                {invoice.taxBreakdown.map((line) => (
                  <TableRow key={line.rateBp}>
                    <TableCell className="tabular-nums">{rate(line.rateBp)}</TableCell>
                    <TableCell align="right">
                      <Amount cents={line.netCents} />
                    </TableCell>
                    <TableCell align="right">
                      <Amount cents={line.vatCents} />
                    </TableCell>
                    <TableCell align="right">
                      <Amount cents={line.grossCents} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableHead scope="row">Summe</TableHead>
                  <TableCell align="right">
                    <Amount cents={invoice.netCents} emphasize />
                  </TableCell>
                  <TableCell align="right">
                    <Amount cents={invoice.taxCents} emphasize />
                  </TableCell>
                  <TableCell align="right">
                    <Amount cents={invoice.totalCents} emphasize />
                  </TableCell>
                </TableRow>
              </TableFooter>
            </Table>
            <DataList
              items={[
                { label: "Netto", value: <Amount cents={invoice.netCents} /> },
                { label: "Steuer", value: <Amount cents={invoice.taxCents} /> },
                ...(invoice.bolloCents > 0
                  ? [{ label: "Imposta di bollo (trägt der Verkäufer, nicht in der Summe enthalten)", value: <Amount cents={invoice.bolloCents} /> }]
                  : []),
                { label: `Gesamtbetrag (${invoice.currency})`, value: <Amount cents={invoice.totalCents} emphasize /> },
              ]}
            />
          </Section>

          <Section title="Rechtshinweise auf dem Dokument">
            {invoice.legalNotes.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border px-5 py-8 text-center text-sm text-muted-foreground">
                Für dieses Dokument sind keine besonderen Rechtshinweise erforderlich.
              </p>
            ) : (
              <ul className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-5 text-sm leading-relaxed text-foreground shadow-xs">
                {invoice.legalNotes.map((note, index) => (
                  <li key={index} className="whitespace-pre-line">
                    {note}
                  </li>
                ))}
              </ul>
            )}
            {otherDocuments.length > 0 ? (
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold text-foreground">Weitere Dokumente dieser Bestellung</h3>
                <ul className="flex flex-col gap-1 text-sm">
                  {otherDocuments.map((item) => (
                    <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <Link href={`${BASE}/${item.id}`} className="font-medium text-accent underline-offset-4 hover:underline">
                        {item.fullNumber}
                      </Link>
                      <span className="text-muted-foreground">{labelOf(DOCUMENT_TYPE_LABELS, item.type)}</span>
                      <Amount cents={item.totalCents} />
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </Section>
        </div>

        <Section
          title="Übermittlung an das SdI"
          description="Der Shop erzeugt das FatturaPA-XML; hochgeladen wird es von Ihnen im Portal „Fatture e Corrispettivi“ oder durch Ihren Intermediär."
        >
          {sdiRelevant ? (
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
              <div className="rounded-xl border border-border bg-surface p-5 shadow-xs">
                {canWrite ? (
                  <InvoiceSdiPanel
                    invoiceId={invoice.id}
                    sdiStatus={invoice.sdiStatus}
                    sdiIdentifier={invoice.sdiIdentifier}
                    hasXml={hasXml}
                    regenerateAction={regenerateXmlAction}
                    markExportedAction={markExportedAction}
                    setSdiResultAction={setSdiResultAction}
                  />
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Nur lesender Zugriff: XML und PDF lassen sich herunterladen; Status und Neuerzeugung ändert die Buchhaltung. SdI-Übermittlung im
                    Vorbereitungsmodus – der Shop übermittelt nichts.
                  </p>
                )}
              </div>
              <div className="flex flex-col gap-4">
                <DataList
                  className="rounded-xl border border-border bg-surface px-5 shadow-xs"
                  items={[
                    { label: "SdI-Status", value: <StatusBadge kind="sdi" status={invoice.sdiStatus} /> },
                    { label: "SdI-Kennung", value: orDash(invoice.sdiIdentifier) },
                    { label: "Dateiname", value: orDash(invoice.fatturapaFilename) },
                  ]}
                />
                {invoice.fatturapaXml ? (
                  <HelpDetails summary="FatturaPA-XML ansehen">
                    <pre
                      tabIndex={0}
                      aria-label="Inhalt der FatturaPA-Datei"
                      className="max-h-128 overflow-auto rounded-md bg-muted p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground"
                    >
                      {invoice.fatturapaXml}
                    </pre>
                  </HelpDetails>
                ) : null}
              </div>
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-border px-5 py-8 text-center text-sm text-muted-foreground">
              Dieses Dokument geht nicht an das Sistema di Interscambio
              {invoice.type === "receipt" ? " – Zahlungsbelege für Privatkunden erscheinen im Corrispettivi-Register unter „Auswertungen“." : "."}
            </p>
          )}
        </Section>
      </div>
    </>
  );
}
