import type { Metadata } from "next";
import Link from "next/link";
import { Inbox, ListChecks } from "lucide-react";
import { retryJobAction } from "@/app/admin/(panel)/automation/actions";
import { ActionButton } from "@/components/admin/ops/action-form";
import { formatAge, formatDateTime, formatNumber } from "@/components/admin/ops/format";
import { EMAIL_TEMPLATE_LABELS, emailTemplateLabel, jobTypeLabel } from "@/components/admin/ops/labels";
import { pagePermissionOrNull } from "@/components/admin/ops/page-guard";
import { CodeText, FilterBar, LinkTabs, ResultCount } from "@/components/admin/ops/page-parts";
import { jobPayloadSummary } from "@/components/admin/ops/log-display";
import { buildHref, enumParam, pageParam, param, type RawSearchParams } from "@/components/admin/ops/search-params";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import {
  Alert,
  EmptyState,
  Field,
  Input,
  Pagination,
  Select,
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
import { env } from "@/lib/env";
import { pageCountOf } from "@/lib/ui/pagination";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { STATUS_META } from "@/lib/ui/status";
import type { EmailTemplate } from "@/server/contracts";
import { EMAIL_LOG_STATUSES, listEmailLog } from "@/server/email";
import { JOB_STATUSES, JOB_TYPES, getJobStats, listJobs, type JobStats } from "@/server/jobs";

export const metadata: Metadata = { title: "Automatisierung" };
export const dynamic = "force-dynamic";

const BASE = ADMIN_ROUTES.automation;
const PAGE_SIZE = 50;
const TABS = ["jobs", "emails"] as const;
/** Vorlagen fuer den Filter; das E-Mail-Modul prueft den Wert selbst noch einmal gegen seine Vorlagenliste. */
const EMAIL_TEMPLATES = Object.keys(EMAIL_TEMPLATE_LABELS) as EmailTemplate[];
/** Ab dieser Wartezeit eines faelligen Jobs gilt die Verarbeitung als stehend. */
const STALLED_AFTER_MS = 5 * 60 * 1000;

function WorkerStatus({ stats, now }: { stats: JobStats; now: Date }) {
  const stalled = stats.due > 0 && stats.oldestDueAt !== null && now.getTime() - stats.oldestDueAt.getTime() > STALLED_AFTER_MS;
  if (stalled) {
    return (
      <Alert
        tone="danger"
        className="mb-6"
        title={`Die Verarbeitung steht: ${formatNumber(stats.due)} ${stats.due === 1 ? "fälliger Job wartet" : "fällige Jobs warten"}`}
      >
        Der älteste Job ist seit {formatDateTime(stats.oldestDueAt)} fällig ({formatAge(stats.oldestDueAt, now)}). Vermutlich läuft weder der
        Worker-Prozess noch ein Aufruf des Cron-Endpunkts. Solange das so ist, werden keine Rechnungen ausgestellt, keine E-Mails verschickt und
        keine Lieferantenbestellungen übermittelt – siehe „So läuft die Automatisierung“ weiter unten.
      </Alert>
    );
  }
  if (stats.due > 0) {
    return (
      <Alert tone="info" className="mb-6" title={`${formatNumber(stats.due)} ${stats.due === 1 ? "Job ist" : "Jobs sind"} fällig`}>
        Die Verarbeitung erfolgt mit dem nächsten Lauf des Workers bzw. des Cron-Endpunkts. Bleiben Jobs länger als fünf Minuten fällig, erscheint
        hier eine Warnung.
      </Alert>
    );
  }
  return (
    <Alert tone="success" className="mb-6" title="Keine fälligen Jobs">
      {stats.total === 0
        ? "Die Warteschlange ist leer. Ob die Verarbeitung läuft, zeigt sich erst mit dem ersten Job."
        : "Alles Fällige ist verarbeitet. Wartende Jobs sind für einen späteren Zeitpunkt eingeplant."}
    </Alert>
  );
}

function OperationHelp({ cronConfigured }: { cronConfigured: boolean }) {
  return (
    <details className="mt-8 rounded-xl border border-border bg-surface shadow-xs">
      <summary className="cursor-pointer px-5 py-4 text-sm font-semibold text-foreground">So läuft die Automatisierung</summary>
      <div className="flex flex-col gap-3 border-t border-border px-5 py-4 text-sm leading-relaxed text-muted-foreground">
        <p>
          Alles, was nach einer Zahlung geschieht – Rechnung, Bestätigungsmail, Lieferantenbestellung, Feed-Abgleich –, wird als Job in eine
          Warteschlange gestellt. Jobs werden nicht von dieser Oberfläche ausgeführt, sondern von einem der beiden folgenden Wege. Einer davon
          muss dauerhaft eingerichtet sein:
        </p>
        <ul className="flex list-disc flex-col gap-2 pl-5">
          <li>
            <strong className="text-foreground">Worker-Prozess:</strong> <CodeText>npm run worker</CodeText> läuft dauerhaft neben der Anwendung
            (im mitgelieferten Docker-Compose als eigener Dienst), plant wiederkehrende Aufgaben ein und arbeitet fällige Jobs ab.
          </li>
          <li>
            <strong className="text-foreground">Cron-Endpunkt:</strong> Ein externer Zeitplaner ruft etwa jede Minute <CodeText>/api/cron</CodeText>{" "}
            mit dem Header <CodeText>Authorization: Bearer &lt;CRON_SECRET&gt;</CodeText> auf. In dieser Installation ist das Geheimnis{" "}
            <strong className="text-foreground">{cronConfigured ? "gesetzt" : "nicht gesetzt – der Endpunkt antwortet mit 503"}</strong>.
          </li>
        </ul>
        <p>
          Scheitert ein Job, wird er mit wachsendem Abstand wiederholt („Fehlgeschlagen, wird wiederholt“). Nach der letzten Wiederholung gilt er
          als endgültig fehlgeschlagen und bleibt liegen, bis Sie die Ursache behoben haben und ihn hier erneut starten. Jobs sind so gebaut, dass
          ein erneuter Lauf nichts doppelt anlegt.
        </p>
      </div>
    </details>
  );
}

export default async function AutomationPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  // Jobs und E-Mail-Protokoll enthalten Nutzdaten und Adressen: nur mit system.read (Eigentuemer, Administrator).
  const viewer = await pagePermissionOrNull("system.read");
  if (!viewer) {
    return (
      <>
        <AdminPageHeader title="Automatisierung" />
        <Alert tone="warning" title="Keine Berechtigung">
          Jobs und E-Mail-Protokoll sind Konten mit der Berechtigung „Systemstatus und Fehlerprotokoll“ (Eigentümer, Administrator) vorbehalten.
        </Alert>
      </>
    );
  }
  const params = await searchParams;
  const tab = enumParam(params, "tab", TABS) ?? "jobs";
  const page = pageParam(params);
  const now = new Date();
  const stats = await getJobStats();
  const cronConfigured = env().CRON_SECRET !== "";
  const problemCount = stats.byStatus.dead;

  const header = (
    <>
      <AdminPageHeader
        title="Automatisierung"
        description="Warteschlange der Hintergrundaufgaben und Protokoll der verschickten E-Mails."
      />
      <WorkerStatus stats={stats} now={now} />
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Stat label="Fällig" value={formatNumber(stats.due)} hint={stats.oldestDueAt ? `ältester ${formatAge(stats.oldestDueAt, now)}` : "nichts offen"} />
        <Stat label="Wartend" value={formatNumber(stats.byStatus.pending)} hint="eingeplant, inkl. fälliger" />
        <Stat label="Läuft" value={formatNumber(stats.byStatus.running)} />
        <Stat label="Wird wiederholt" value={formatNumber(stats.byStatus.failed)} hint="nach Fehler, automatisch" />
        <Stat
          label="Endgültig fehlgeschlagen"
          value={formatNumber(stats.byStatus.dead)}
          hint={
            stats.byStatus.dead > 0 ? (
              <Link href={buildHref(BASE, { status: "dead" })} className="font-medium text-danger underline underline-offset-4">
                Anzeigen und erneut starten
              </Link>
            ) : (
              `${formatNumber(stats.byStatus.done)} erledigt`
            )
          }
        />
      </div>
      <LinkTabs
        label="Bereiche der Automatisierung"
        items={[
          { href: BASE, label: "Jobs", active: tab === "jobs", count: problemCount },
          { href: buildHref(BASE, { tab: "emails" }), label: "E-Mail-Protokoll", active: tab === "emails" },
        ]}
      />
    </>
  );

  if (tab === "emails") {
    const status = enumParam(params, "status", EMAIL_LOG_STATUSES);
    const template = enumParam(params, "template", EMAIL_TEMPLATES);
    const to = param(params, "to")?.slice(0, 254);
    const log = await listEmailLog({ status, template, to }, { page, pageSize: PAGE_SIZE });
    const filterQuery = { tab: "emails", status, template, to };
    const hasFilter = status !== undefined || template !== undefined || to !== undefined;

    return (
      <>
        {header}
        <FilterBar action={BASE} resetHref={buildHref(BASE, { tab: "emails" })} active={hasFilter} label="E-Mail-Protokoll filtern">
          <input type="hidden" name="tab" value="emails" />
          <Field label="Empfänger" hint="Teil der E-Mail-Adresse" className="lg:col-span-2">
            <Input type="search" name="to" defaultValue={to ?? ""} maxLength={254} autoComplete="off" spellCheck={false} />
          </Field>
          <Field label="Status">
            <Select
              name="status"
              defaultValue={status ?? ""}
              placeholder="Alle Status"
              options={EMAIL_LOG_STATUSES.map((value) => ({ value, label: STATUS_META.email[value]?.label ?? value }))}
            />
          </Field>
          <Field label="Vorlage">
            <Select
              name="template"
              defaultValue={template ?? ""}
              placeholder="Alle Vorlagen"
              options={Object.entries(EMAIL_TEMPLATE_LABELS).map(([value, label]) => ({ value, label }))}
            />
          </Field>
        </FilterBar>
        <ResultCount total={log.total} noun="E-Mail" nounPlural="E-Mails" />
        {log.items.length === 0 ? (
          <EmptyState
            icon={<Inbox />}
            title={hasFilter ? "Keine E-Mail entspricht dem Filter" : "Noch keine E-Mail protokolliert"}
            description={hasFilter ? "Ändern Sie die Suche oder setzen Sie den Filter zurück." : "Jede vom Shop verschickte E-Mail erscheint hier mit Empfänger, Vorlage und Ergebnis."}
            action={
              hasFilter ? (
                <Link href={buildHref(BASE, { tab: "emails" })} className={buttonVariants({ variant: "outline", size: "sm" })}>
                  Filter zurücksetzen
                </Link>
              ) : undefined
            }
          />
        ) : (
          <>
            <Table label="E-Mail-Protokoll">
              <TableHeader>
                <TableRow>
                  <TableHead>Erstellt</TableHead>
                  <TableHead>Empfänger</TableHead>
                  <TableHead>Vorlage</TableHead>
                  <TableHead>Betreff</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Gesendet</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {log.items.map((mail) => (
                  <TableRow key={mail.id}>
                    <TableCell className="whitespace-nowrap">{formatDateTime(mail.createdAt)}</TableCell>
                    <TableCell className="max-w-64 break-all">{mail.to}</TableCell>
                    <TableCell>
                      {emailTemplateLabel(mail.template)}
                      {mail.locale ? <span className="text-muted-foreground uppercase"> · {mail.locale}</span> : null}
                    </TableCell>
                    <TableCell className="max-w-80 min-w-48 break-words">{mail.subject || "–"}</TableCell>
                    <TableCell className="max-w-72">
                      <StatusBadge kind="email" status={mail.status} />
                      {mail.error ? (
                        <div className="mt-1">
                          <CodeText className="text-danger">{mail.error}</CodeText>
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{formatDateTime(mail.sentAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Pagination page={page} pageCount={pageCountOf(log.total, PAGE_SIZE)} hrefFor={(p) => buildHref(BASE, { ...filterQuery, page: p })} className="mt-6" />
          </>
        )}
        <OperationHelp cronConfigured={cronConfigured} />
      </>
    );
  }

  const status = enumParam(params, "status", JOB_STATUSES);
  const type = enumParam(params, "type", JOB_TYPES);
  const jobs = await listJobs({ status, type }, { page, pageSize: PAGE_SIZE });
  const filterQuery = { status, type };
  const hasFilter = status !== undefined || type !== undefined;

  return (
    <>
      {header}
      <FilterBar action={BASE} resetHref={BASE} active={hasFilter} label="Jobs filtern">
        <Field label="Status">
          <Select
            name="status"
            defaultValue={status ?? ""}
            placeholder="Alle Status"
            options={JOB_STATUSES.map((value) => ({ value, label: STATUS_META.job[value]?.label ?? value }))}
          />
        </Field>
        <Field label="Typ" className="lg:col-span-2">
          <Select name="type" defaultValue={type ?? ""} placeholder="Alle Typen" options={JOB_TYPES.map((value) => ({ value, label: jobTypeLabel(value) }))} />
        </Field>
      </FilterBar>

      <ResultCount total={jobs.total} noun="Job" nounPlural="Jobs" />

      {jobs.items.length === 0 ? (
        <EmptyState
          icon={<ListChecks />}
          title={hasFilter ? "Kein Job entspricht dem Filter" : "Noch keine Jobs"}
          description={hasFilter ? "Ändern Sie den Filter oder setzen Sie ihn zurück." : "Jobs entstehen mit der ersten bezahlten Bestellung, dem ersten Feed-Abgleich und den wiederkehrenden Aufgaben des Workers."}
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
          <Table label="Jobs">
            <TableHeader>
              <TableRow>
                <TableHead>Aufgabe</TableHead>
                <TableHead>Status</TableHead>
                <TableHead align="right">Versuche</TableHead>
                <TableHead>Fällig</TableHead>
                <TableHead>Angelegt</TableHead>
                <TableHead>Beendet</TableHead>
                <TableHead>Letzter Fehler</TableHead>
                <TableHead align="right">
                  <span className="sr-only">Aktionen</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {jobs.items.map((job) => {
                const summary = jobPayloadSummary(job.type, job.payload);
                const retryable = job.status === "dead" || job.status === "failed";
                const overdue = job.status === "pending" && now.getTime() - job.runAt.getTime() > STALLED_AFTER_MS;
                return (
                  <TableRow key={job.id}>
                    <TableCell className="min-w-56">
                      <div className="font-medium text-foreground">{jobTypeLabel(job.type)}</div>
                      <div className="font-mono text-xs text-muted-foreground">{job.type}</div>
                      {summary.length > 0 ? (
                        <dl className="mt-1 text-xs text-muted-foreground">
                          {summary.map((entry) => (
                            <div key={entry.label} className="flex gap-1">
                              <dt>{entry.label}:</dt>
                              <dd className="font-mono break-all">{entry.label === "Vorlage" ? emailTemplateLabel(entry.value) : entry.value}</dd>
                            </div>
                          ))}
                        </dl>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <StatusBadge kind="job" status={job.status} />
                    </TableCell>
                    <TableCell align="right" className="whitespace-nowrap tabular-nums">
                      {job.attempts} / {job.maxAttempts}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {job.status === "pending" || job.status === "failed" ? (
                        <>
                          {formatDateTime(job.runAt)}
                          {overdue ? <div className="text-xs font-medium text-danger">überfällig</div> : null}
                        </>
                      ) : (
                        <span className="text-muted-foreground">–</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{formatDateTime(job.createdAt)}</TableCell>
                    <TableCell className="whitespace-nowrap">{formatDateTime(job.finishedAt)}</TableCell>
                    <TableCell className="max-w-md min-w-56">
                      {job.lastError ? (
                        job.lastError.length > 200 ? (
                          <details>
                            <summary className="cursor-pointer">
                              <CodeText className={job.status === "done" ? undefined : "text-danger"}>{job.lastError.slice(0, 200)}…</CodeText>
                            </summary>
                            <div className="mt-2">
                              <CodeText>{job.lastError}</CodeText>
                            </div>
                          </details>
                        ) : (
                          <CodeText className={job.status === "done" ? undefined : "text-danger"}>{job.lastError}</CodeText>
                        )
                      ) : (
                        <span className="text-muted-foreground">–</span>
                      )}
                    </TableCell>
                    <TableCell align="right">
                      {retryable ? (
                        <ActionButton action={retryJobAction} fields={{ id: job.id }} align="end" success="Neu eingeplant.">
                          Erneut versuchen
                        </ActionButton>
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <Pagination page={page} pageCount={pageCountOf(jobs.total, PAGE_SIZE)} hrefFor={(p) => buildHref(BASE, { ...filterQuery, page: p })} className="mt-6" />
        </>
      )}
      <OperationHelp cronConfigured={cronConfigured} />
    </>
  );
}
