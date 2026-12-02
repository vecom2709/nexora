import type { Metadata } from "next";
import { DatabaseBackup } from "lucide-react";
import { CodeText, Section } from "@/components/admin/ops/page-parts";
import { buildHref, pageParam, type RawSearchParams } from "@/components/admin/ops/search-params";
import { BackupNowForm } from "@/components/admin/ops/system/backup-now-form";
import { fmtBytes, fmtDateTime } from "@/components/admin/ops/system/format";
import { OPS_ROUTES } from "@/components/admin/ops/system/routes";
import { adminUiLocale, pagePermission, paginationLabels } from "@/components/admin/ops/system/server-i18n";
import { HealthBadge } from "@/components/admin/ops/system/status-parts";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Alert, EmptyState, Pagination, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui";
import { getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { pageCountOf } from "@/lib/ui/pagination";
import { backupDirectory, databaseDriver, isBackupRunning, latestHeartbeat, listBackupRuns, readHeartbeats } from "@/server/ops";
import { backupNowAction } from "./actions";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("ops");
  return { title: t("backups.title") };
}

const PAGE_SIZE = 25;
const STATUS_HEALTH = { running: "neutral", succeeded: "ok", failed: "danger" } as const;

function duration(from: Date, to: Date | null): string {
  if (!to) return "–";
  const seconds = Math.max(0, Math.round((to.getTime() - from.getTime()) / 1000));
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, "0")} s`;
}

/** Befehle der Wiederherstellung je Betriebsart (Code, nicht uebersetzt). */
const RESTORE_COMMANDS = {
  pglite: ["# Shop und Worker beenden, dann:", "bash scripts/restore.sh pglite-dump backups/nexora-pglite-JJJJMMTT-HHMMSS.tar.gz"],
  docker: [
    "docker compose cp worker:/app/backups ./backups-container",
    "bash scripts/restore.sh docker ./backups-container/nexora-db-JJJJMMTT-HHMMSS.dump",
    "docker compose up -d",
  ],
  postgres: ["sudo systemctl stop shop-app shop-worker", "bash scripts/restore.sh postgres /var/backups/shop/nexora-db-JJJJMMTT-HHMMSS.dump", "npm run db:migrate && sudo systemctl start shop-app shop-worker"],
} as const;

export default async function BackupsPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  await pagePermission("backups.manage");
  const [t, common, locale, labels] = await Promise.all([getAdminTranslations("ops"), getAdminTranslations("common"), adminUiLocale(), paginationLabels()]);
  const page = pageParam(await searchParams);
  const [runs, running, beats] = await Promise.all([listBackupRuns({ page, pageSize: PAGE_SIZE }), isBackupRunning(), readHeartbeats()]);
  const processing = latestHeartbeat(beats);
  const driver = databaseDriver();
  const lastSuccess = runs.items.find((r) => r.status === "succeeded");

  return (
    <AdminIntlProvider namespaces={["ops"]}>
      <AdminPageHeader title={t("backups.title")} description={t("backups.description")} />

      {running ? (
        <Alert tone="info" className="mb-6" title={t("backups.runningTitle")}>
          {t("backups.runningText")}
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Section title={t("backups.nowTitle")} description={t(driver === "pg" ? "backups.nowTextPg" : "backups.nowTextPglite")} className="xl:col-span-2">
          <BackupNowForm action={backupNowAction} disabled={running} />
          <p className="mt-4 text-sm text-muted-foreground">{processing.fresh ? t("backups.viaWorker") : t("backups.direct")}</p>
          <p className="mt-2 text-sm text-muted-foreground">
            {t("backups.target")} <span className="font-mono text-xs">{backupDirectory()}</span>
          </p>
          <p className="mt-2 text-sm text-muted-foreground">{t("backups.rotation")}</p>
        </Section>
        <Section title={t("backups.autoTitle")}>
          <p className="text-sm text-muted-foreground">{t("backups.autoText")}</p>
          <p className="mt-3 text-sm text-muted-foreground">{t("backups.envNote")}</p>
          <p className="mt-3 text-sm font-medium text-foreground">
            {lastSuccess ? t("backups.lastSuccess", { date: fmtDateTime(lastSuccess.finishedAt, locale) }) : t("backups.noSuccessYet")}
          </p>
        </Section>
      </div>

      <h2 className="mt-8 mb-3 text-lg font-semibold text-foreground">{t("backups.historyTitle")}</h2>
      {runs.items.length === 0 ? (
        <EmptyState icon={<DatabaseBackup />} title={t("backups.emptyTitle")} description={t("backups.emptyText")} />
      ) : (
        <>
          <Table label={t("backups.historyTitle")}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("backups.colStarted")}</TableHead>
                <TableHead>{t("backups.colKind")}</TableHead>
                <TableHead>{t("backups.colStatus")}</TableHead>
                <TableHead>{t("backups.colFile")}</TableHead>
                <TableHead align="right">{t("backups.colSize")}</TableHead>
                <TableHead>{t("backups.colDuration")}</TableHead>
                <TableHead>{t("backups.colTrigger")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.items.map((run) => (
                <TableRow key={run.id}>
                  <TableCell className="whitespace-nowrap">{fmtDateTime(run.startedAt, locale)}</TableCell>
                  <TableCell>{t(`backups.kinds.${run.kind === "files" || run.kind === "full" ? run.kind : "database"}`)}</TableCell>
                  <TableCell>
                    <HealthBadge health={STATUS_HEALTH[run.status]}>{common(`status.${run.status}`)}</HealthBadge>
                    {run.error ? <CodeText className="mt-1 block max-w-md">{run.error}</CodeText> : null}
                  </TableCell>
                  <TableCell className="max-w-64 font-mono text-xs break-all">{run.fileName ?? "–"}</TableCell>
                  <TableCell align="right" className="whitespace-nowrap tabular-nums">
                    {fmtBytes(run.sizeBytes, locale) ?? "–"}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{duration(run.startedAt, run.finishedAt)}</TableCell>
                  <TableCell>{run.triggeredBy ? t("backups.triggerUser") : t("backups.triggerSystem")}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pagination page={runs.page} pageCount={pageCountOf(runs.total, PAGE_SIZE)} hrefFor={(p) => buildHref(OPS_ROUTES.backups, { page: p })} labels={labels} className="mt-6" />
        </>
      )}

      <Section id="restore" title={t("backups.restoreTitle")} description={t("backups.restoreIntro")} className="mt-8">
        <div className="flex flex-col gap-6">
          {(["pglite", "docker", "postgres"] as const).map((variant) => (
            <div key={variant}>
              <h3 className="text-sm font-semibold text-foreground">{t(`backups.restore.${variant}.title`)}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{t(`backups.restore.${variant}.text`)}</p>
              <pre className="mt-2 overflow-x-auto rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs text-foreground">{RESTORE_COMMANDS[variant].join("\n")}</pre>
            </div>
          ))}
          <Alert tone="warning" title={t("backups.envWarningTitle")}>
            {t("backups.envWarningText")}
          </Alert>
        </div>
      </Section>

      <Section id="restore-test" title={t("backups.testTitle")} className="mt-6">
        <ol className="list-decimal space-y-2 pl-5 text-sm text-foreground">
          <li>{t("backups.testStep1")}</li>
          <li>{t("backups.testStep2")}</li>
          <li>{t("backups.testStep3")}</li>
          <li>{t("backups.testStep4")}</li>
        </ol>
        <pre className="mt-3 overflow-x-auto rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs text-foreground">
          {"PGLITE_DIR=/tmp/nexora-test/.data bash scripts/restore.sh pglite-dump backups/nexora-pglite-JJJJMMTT-HHMMSS.tar.gz --yes"}
        </pre>
        <p className="mt-3 text-sm text-muted-foreground">{t("backups.testNote")}</p>
      </Section>
    </AdminIntlProvider>
  );
}
