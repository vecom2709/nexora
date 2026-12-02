import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { syncSupplierNowAction } from "@/app/admin/(panel)/suppliers/actions";
import { ActionButton } from "@/components/admin/ops/action-form";
import { FeedMappingForm } from "@/components/admin/ops/feed-mapping-form";
import { mappingToFormValues } from "@/components/admin/ops/feed-mapping";
import { formatAge, formatDateTime, formatDuration, formatInterval, formatNumber } from "@/components/admin/ops/format";
import { pagePermission } from "@/components/admin/ops/page-guard";
import { CodeText, Section } from "@/components/admin/ops/page-parts";
import { buildHref, isUuid, param, type RawSearchParams } from "@/components/admin/ops/search-params";
import { SupplierForm, type SupplierFormValues } from "@/components/admin/ops/supplier-form";
import { supplierTypeLabel } from "@/components/admin/ops/supplier-input";
import { ORDER_CHANNEL_LABELS, hasCatalogSource, orderChannelOf, selectableAdapters } from "@/components/admin/ops/supplier-view";
import { FeedUploadForm } from "@/components/admin/ops/upload-forms";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import {
  Alert,
  Badge,
  EmptyState,
  Stat,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  buttonVariants,
} from "@/components/ui";
import { formatMoney } from "@/lib/money";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { getSupplier, getSupplierStats, listAdapters, listSyncRuns } from "@/server/suppliers";

export const metadata: Metadata = { title: "Lieferant" };
export const dynamic = "force-dynamic";

const RUN_LIMIT = 25;
const SHOWN_RUN_ERRORS = 20;

export default async function SupplierDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<RawSearchParams>;
}) {
  await pagePermission("suppliers.read");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const supplier = await getSupplier(id);
  if (!supplier) notFound();

  const [stats, runs, query] = await Promise.all([getSupplierStats(id), listSyncRuns(id, RUN_LIMIT), searchParams]);
  const allAdapters = listAdapters();
  const adapters = selectableAdapters(allAdapters);
  const justCreated = param(query, "created") === "1";

  const isFeed = supplier.type === "csv_feed" || supplier.type === "xml_feed";
  const format = supplier.type === "xml_feed" ? "xml" : "csv";
  const channel = orderChannelOf(supplier, allAdapters);
  const canFetch = hasCatalogSource(supplier, allAdapters);
  const canSync = canFetch && (!isFeed || supplier.feedMapping !== null);
  const unsent = stats.purchaseOrders.open + stats.purchaseOrders.failed;
  const purchaseOrdersHref = buildHref(ADMIN_ROUTES.purchaseOrders, { supplier: supplier.id });

  const formValues: SupplierFormValues = {
    id: supplier.id,
    code: supplier.code,
    name: supplier.name,
    type: supplier.type,
    adapter: supplier.adapter ?? "",
    orderEmail: supplier.orderEmail ?? "",
    feedUrl: supplier.feedUrl ?? "",
    country: supplier.country ?? "",
    vatNumber: supplier.vatNumber ?? "",
    leadTimeDays: supplier.leadTimeDays,
    syncIntervalMinutes: supplier.syncIntervalMinutes,
    autoForward: supplier.autoForward,
    active: supplier.active,
    notes: supplier.notes ?? "",
    hasCredentials: supplier.hasCredentials,
  };

  return (
    <>
      <AdminPageHeader
        title={supplier.name}
        description={
          <>
            <span className="font-mono">{supplier.code}</span> · {supplierTypeLabel(supplier.type)} · Bestellweg: {ORDER_CHANNEL_LABELS[channel]}
            {supplier.autoForward ? " (automatisch)" : " (nach Freigabe)"}
          </>
        }
        breadcrumbs={[{ label: "Lieferanten", href: ADMIN_ROUTES.suppliers }, { label: supplier.name }]}
        actions={
          <>
            {supplier.active ? <Badge tone="success" dot>Aktiv</Badge> : <Badge dot>Inaktiv</Badge>}
            <Link href={purchaseOrdersHref} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Bestellungen anzeigen
            </Link>
          </>
        }
      />

      {justCreated ? (
        <Alert tone="success" className="mb-6" title="Lieferant angelegt">
          {isFeed
            ? "Als Nächstes ordnen Sie unten die Spalten des Feeds zu. Erst danach können Artikel abgeglichen oder importiert werden."
            : "Die Angaben können Sie unten jederzeit ändern."}
        </Alert>
      ) : null}

      {isFeed && !supplier.feedMapping ? (
        <Alert tone="warning" className="mb-6" title="Feldzuordnung fehlt">
          Für diesen Feed ist noch keine Zuordnung gespeichert. Ohne sie ist weder ein Abgleich noch ein Datei-Import möglich –{" "}
          <a href="#mapping" className="font-medium underline underline-offset-4">
            zur Feed-Zuordnung
          </a>
          .
        </Alert>
      ) : null}

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Produkte" value={formatNumber(stats.productCount)} hint={`${formatNumber(stats.activeProductCount)} aktiv im Shop`} />
        <Stat label="Varianten mit Bestand" value={formatNumber(stats.variantsInStock)} hint={`von ${formatNumber(stats.variantCount)} Varianten`} />
        <Stat label="Lagerwert (Einkauf)" value={formatMoney(stats.stockCostCents, "de")} hint="Bestand × Einkaufspreis" />
        <Stat
          label="Einkaufsvolumen"
          value={formatMoney(stats.purchaseVolumeCents, "de")}
          hint={
            <>
              {formatNumber(stats.purchaseOrders.total)} {stats.purchaseOrders.total === 1 ? "Bestellung" : "Bestellungen"}
              {unsent > 0 ? <span className="font-medium text-warning"> · {formatNumber(unsent)} noch nicht übermittelt</span> : null}
            </>
          }
        />
      </div>

      <div className="flex flex-col gap-6">
        {supplier.type !== "manual" ? (
          <Section
            id="sync"
            title="Abgleich"
            description={
              supplier.type === "api"
                ? "Bestand, Einkaufspreise und – je nach Adapter – neue Artikel werden über den API-Adapter abgerufen."
                : "Bestand und Einkaufspreise werden aus dem Feed übernommen. Artikel, die im Feed fehlen, werden auf Bestand 0 gesetzt."
            }
          >
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="flex flex-col gap-4">
                <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-muted-foreground">Automatisch</dt>
                    <dd className="font-medium text-foreground">{supplier.active ? formatInterval(supplier.syncIntervalMinutes) : "aus (Lieferant inaktiv)"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Letzter Abgleich</dt>
                    <dd className="font-medium text-foreground">
                      {stats.lastSync ? (
                        <span className="inline-flex flex-wrap items-center gap-2">
                          <StatusBadge kind="sync" status={stats.lastSync.status} />
                          {formatAge(stats.lastSync.finishedAt ?? stats.lastSync.startedAt)}
                        </span>
                      ) : (
                        "Noch nie"
                      )}
                    </dd>
                  </div>
                </dl>
                <ActionButton
                  action={syncSupplierNowAction}
                  fields={{ id: supplier.id }}
                  variant="secondary"
                  size="md"
                  disabled={!canSync}
                  success="Der Abgleich ist eingereiht und startet mit dem nächsten Lauf der Automatisierung. Das Ergebnis erscheint unten im Verlauf."
                >
                  Jetzt synchronisieren
                </ActionButton>
                {!canSync ? (
                  <p className="text-sm text-muted-foreground">
                    {isFeed
                      ? !supplier.feedUrl
                        ? "Ohne Feed-URL ist nur der Datei-Import möglich."
                        : "Bitte zuerst die Feldzuordnung speichern."
                      : "Der gewählte Adapter stellt keinen Katalog bereit."}
                  </p>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Der Abgleich läuft im Hintergrund. Ob die Verarbeitung aktiv ist, zeigt die{" "}
                    <Link href={ADMIN_ROUTES.automation} className="font-medium text-accent underline underline-offset-4">
                      Automatisierung
                    </Link>
                    .
                  </p>
                )}
              </div>
              {isFeed ? (
                <div className="flex flex-col gap-3 border-t border-border pt-6 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
                  <h3 className="text-sm font-semibold text-foreground">Einmaliger Import aus einer Datei</h3>
                  <FeedUploadForm supplierId={supplier.id} format={format} hasMapping={supplier.feedMapping !== null} />
                </div>
              ) : null}
            </div>
          </Section>
        ) : null}

        {isFeed ? (
          <Section
            id="mapping"
            title="Feed-Zuordnung"
            description="Legt fest, welche Spalte des Feeds welches Feld füllt, wie der Verkaufspreis gebildet wird und ob unbekannte Artikel angelegt werden."
          >
            <FeedMappingForm
              supplierId={supplier.id}
              format={format}
              initial={mappingToFormValues(supplier.feedMapping)}
              hasFeedUrl={Boolean(supplier.feedUrl)}
              hasCredentials={supplier.hasCredentials}
              hasSavedMapping={supplier.feedMapping !== null}
            />
          </Section>
        ) : null}

        <Section id="master" title="Stammdaten und Anbindung" description={`Angelegt am ${formatDateTime(supplier.createdAt)}, zuletzt geändert am ${formatDateTime(supplier.updatedAt)}.`}>
          <SupplierForm values={formValues} adapters={adapters} />
        </Section>

        {supplier.type !== "manual" || runs.length > 0 ? (
          <Section id="runs" title="Verlauf der Abgleiche" description={`Die letzten ${RUN_LIMIT} Läufe – automatisch, manuell angestoßen oder aus einer Datei.`}>
            {runs.length === 0 ? (
              <EmptyState title="Noch kein Abgleich" description="Sobald der Feed zum ersten Mal abgeglichen oder eine Datei importiert wurde, erscheint der Lauf hier." />
            ) : (
              <Table label="Verlauf der Abgleiche">
                <TableHeader>
                  <TableRow>
                    <TableHead>Beginn</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead align="right">Dauer</TableHead>
                    <TableHead align="right">Gelesen</TableHead>
                    <TableHead align="right">Aktualisiert</TableHead>
                    <TableHead align="right">Neu</TableHead>
                    <TableHead align="right">Übersprungen</TableHead>
                    <TableHead align="right">Bestand 0</TableHead>
                    <TableHead>Fehler</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {runs.map((run) => {
                    const errors = run.stats?.errors ?? [];
                    return (
                      <TableRow key={run.id}>
                        <TableCell className="whitespace-nowrap">{formatDateTime(run.startedAt)}</TableCell>
                        <TableCell>
                          <StatusBadge kind="sync" status={run.status} />
                        </TableCell>
                        <TableCell align="right" className="whitespace-nowrap tabular-nums">
                          {formatDuration(run.startedAt, run.finishedAt)}
                        </TableCell>
                        <TableCell align="right" className="tabular-nums">{run.stats ? formatNumber(run.stats.read) : "–"}</TableCell>
                        <TableCell align="right" className="tabular-nums">{run.stats ? formatNumber(run.stats.updated) : "–"}</TableCell>
                        <TableCell align="right" className="tabular-nums">{run.stats ? formatNumber(run.stats.created) : "–"}</TableCell>
                        <TableCell align="right" className="tabular-nums">{run.stats ? formatNumber(run.stats.skipped) : "–"}</TableCell>
                        <TableCell align="right" className="tabular-nums">{run.stats ? formatNumber(run.stats.deactivated) : "–"}</TableCell>
                        <TableCell className="max-w-md min-w-56">
                          {run.error ? <CodeText className="text-danger">{run.error}</CodeText> : null}
                          {errors.length > 0 ? (
                            <details>
                              <summary className="cursor-pointer text-sm font-medium text-warning">
                                {formatNumber(errors.length)} {errors.length === 1 ? "Zeile mit Fehler" : "Zeilen mit Fehler"}
                              </summary>
                              <ul className="mt-2 flex list-disc flex-col gap-1 pl-5">
                                {errors.slice(0, SHOWN_RUN_ERRORS).map((message, index) => (
                                  <li key={index}>
                                    <CodeText>{message}</CodeText>
                                  </li>
                                ))}
                              </ul>
                              {errors.length > SHOWN_RUN_ERRORS ? (
                                <p className="mt-2 text-xs text-muted-foreground">Weitere {formatNumber(errors.length - SHOWN_RUN_ERRORS)} Meldungen werden nicht angezeigt.</p>
                              ) : null}
                            </details>
                          ) : null}
                          {!run.error && errors.length === 0 ? <span className="text-muted-foreground">–</span> : null}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </Section>
        ) : null}
      </div>
    </>
  );
}
