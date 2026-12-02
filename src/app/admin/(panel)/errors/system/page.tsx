import type { Metadata } from "next";
import Link from "next/link";
import { LinkTabs } from "@/components/admin/ops/page-parts";
import { fmtBytes, fmtDateTime, fmtNumber } from "@/components/admin/ops/system/format";
import { OPS_ROUTES } from "@/components/admin/ops/system/routes";
import { adminUiLocale, pagePermission } from "@/components/admin/ops/system/server-i18n";
import { StatusCard, ValueList, type Health } from "@/components/admin/ops/system/status-parts";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Alert, buttonVariants } from "@/components/ui";
import { getAdminTranslations } from "@/i18n/admin";
import { getOperationsOverview, type DiskInfo } from "@/server/ops";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("ops");
  return { title: t("system.title") };
}

/** Unter 10 % freiem Speicher wird gewarnt, unter 3 % gilt es als kritisch. */
function diskHealth(info: DiskInfo): Health {
  if (!info || info.totalBytes <= 0) return "neutral";
  const ratio = info.freeBytes / info.totalBytes;
  return ratio < 0.03 ? "danger" : ratio < 0.1 ? "warning" : "ok";
}

export default async function SystemStatusPage() {
  await pagePermission("system.read");
  const [t, common, locale] = await Promise.all([getAdminTranslations("ops"), getAdminTranslations("common"), adminUiLocale()]);
  const s = await getOperationsOverview();
  const unknown = common("status.unknown");
  const notConnected = common("status.notConnected");
  const connected = common("status.connected");

  const processingHealth: Health = !s.database.ok ? "danger" : s.processing.fresh ? (s.jobs.dead > 0 || s.jobs.missingHandlers.length > 0 ? "warning" : "ok") : "danger";
  const backupHealth: Health = !s.lastBackup ? "warning" : s.lastBackup.status === "failed" ? "danger" : s.lastBackup.status === "running" ? "neutral" : "ok";
  const backupAgeDays = s.lastSuccessfulBackupAt ? (s.checkedAt.getTime() - s.lastSuccessfulBackupAt.getTime()) / 86_400_000 : null;
  const backupStale = backupAgeDays === null || backupAgeDays > 2;
  const disk = (info: DiskInfo) =>
    info ? t("system.diskValue", { free: fmtBytes(info.freeBytes, locale) ?? unknown, total: fmtBytes(info.totalBytes, locale) ?? unknown }) : unknown;
  const stateLabel = (state: "connected" | "not_connected" | "error") => (state === "connected" ? connected : state === "error" ? common("status.connectionError") : notConnected);

  return (
    <>
      <AdminPageHeader title={t("system.title")} description={t("system.description", { time: fmtDateTime(s.checkedAt, locale) })} />
      <LinkTabs
        label={t("errors.tabsLabel")}
        items={[
          { href: OPS_ROUTES.errors, label: t("errors.tab"), active: false, count: s.unresolvedErrors },
          { href: OPS_ROUTES.system, label: t("system.tab"), active: true },
        ]}
      />

      {!s.database.ok ? (
        <Alert tone="danger" className="mb-6" title={t("system.dbDownTitle")}>
          {t("system.dbDownText")}
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <StatusCard title={t("system.database")} health={s.database.ok ? "ok" : "danger"} healthLabel={s.database.ok ? t("system.ok") : t("system.unavailable")}>
          <ValueList
            items={[
              { label: t("system.driver"), value: s.database.driver === "pg" ? "PostgreSQL" : s.database.driver === "pglite" ? t("system.pglite") : unknown },
              { label: t("system.latency"), value: s.database.latencyMs === null ? unknown : `${fmtNumber(s.database.latencyMs, locale)} ms` },
            ]}
          />
        </StatusCard>

        <StatusCard
          title={t("system.processing")}
          health={processingHealth}
          healthLabel={s.processing.fresh ? t("system.processingActive") : t("system.processingStale")}
        >
          <ValueList
            items={[
              {
                label: t("system.lastHeartbeat"),
                value: s.processing.lastBeatAt
                  ? t("system.heartbeatValue", { time: fmtDateTime(s.processing.lastBeatAt, locale), source: t(`system.source.${s.processing.source ?? "worker"}`) })
                  : t("system.neverSeen"),
              },
              { label: t("system.workerHeartbeat"), value: s.heartbeats.worker ? fmtDateTime(s.heartbeats.worker.at, locale) : t("system.neverSeen") },
              { label: t("system.jobsDue"), value: fmtNumber(s.jobsDue, locale) },
              { label: t("system.oldestDue"), value: s.jobs.oldestDueAt ? fmtDateTime(s.jobs.oldestDueAt, locale) : common("values.none") },
              { label: t("system.jobsPending"), value: fmtNumber(s.jobs.pending, locale) },
              { label: t("system.jobsFailed"), value: fmtNumber(s.jobsFailed, locale) },
              { label: t("system.jobsDead"), value: fmtNumber(s.jobs.dead, locale) },
            ]}
          />
          {!s.processing.fresh ? <p className="text-sm text-muted-foreground">{t("system.processingHint")}</p> : null}
          {s.jobs.missingHandlers.length > 0 ? (
            <div className="text-sm">
              <p className="font-medium text-foreground">{t("system.missingHandlers", { count: s.jobs.missingHandlers.length })}</p>
              <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                {s.jobs.missingHandlers.map((h) => (
                  <li key={h.type}>
                    <span className="font-mono">{h.type}</span> ({h.module})
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {s.extensionFailures.length > 0 ? (
            <div className="text-sm">
              <p className="font-medium text-danger">{t("system.extensionFailures")}</p>
              <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                {s.extensionFailures.map((f) => (
                  <li key={f.module}>
                    <span className="font-mono">{f.module}</span>: {f.error}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <Link href={OPS_ROUTES.automation} className={buttonVariants({ variant: "outline", size: "sm", className: "self-start" })}>
            {t("system.toAutomation")}
          </Link>
        </StatusCard>

        <StatusCard
          title={t("system.backup")}
          health={backupStale && backupHealth === "ok" ? "warning" : backupHealth}
          healthLabel={!s.lastBackup ? t("system.noBackup") : t(`system.backupStatus.${s.lastBackup.status}`)}
        >
          <ValueList
            items={[
              { label: t("system.lastBackupRun"), value: s.lastBackup ? fmtDateTime(s.lastBackup.finishedAt, locale) : t("system.noBackup") },
              { label: t("system.lastSuccessfulBackup"), value: s.lastSuccessfulBackupAt ? fmtDateTime(s.lastSuccessfulBackupAt, locale) : t("system.noBackup") },
              { label: t("system.backupSize"), value: fmtBytes(s.lastBackup?.sizeBytes ?? null, locale) ?? unknown },
              { label: t("system.backupDir"), value: <span className="font-mono text-xs">{s.backupDir}</span> },
            ]}
          />
          {backupStale ? <p className="text-sm text-warning">{t("system.backupStale")}</p> : null}
          <Link href={OPS_ROUTES.backups} className={buttonVariants({ variant: "outline", size: "sm", className: "self-start" })}>
            {t("system.toBackups")}
          </Link>
        </StatusCard>

        <StatusCard
          title={t("system.integrations")}
          health={s.integrations.stripe === "not_connected" || s.integrations.smtp !== "connected" ? "warning" : "ok"}
          healthLabel={s.integrations.stripe === "live" ? t("system.stripeLive") : s.integrations.stripe === "test" ? t("system.stripeTest") : t("system.stripeNotConnected")}
        >
          <ValueList
            items={[
              {
                label: "Stripe",
                value: s.integrations.stripe === "live" ? t("system.stripeLive") : s.integrations.stripe === "test" ? t("system.stripeTest") : notConnected,
              },
              { label: t("system.smtp"), value: stateLabel(s.integrations.smtp) },
              { label: "Telegram", value: stateLabel(s.integrations.telegram) },
            ]}
          />
          <p className="text-sm text-muted-foreground">{t("system.integrationsHint")}</p>
        </StatusCard>

        <StatusCard
          title={t("system.disk")}
          health={[diskHealth(s.disk.data), diskHealth(s.disk.backups)].includes("danger") ? "danger" : [diskHealth(s.disk.data), diskHealth(s.disk.backups)].includes("warning") ? "warning" : s.disk.data ? "ok" : "neutral"}
          healthLabel={s.disk.data ? t("system.ok") : unknown}
        >
          <ValueList
            items={[
              { label: t("system.diskData"), value: disk(s.disk.data) },
              { label: t("system.diskBackups"), value: disk(s.disk.backups) },
            ]}
          />
        </StatusCard>

        <StatusCard title={t("system.version")} health="neutral" healthLabel={t(`system.env.${s.environment}`)}>
          <ValueList
            items={[
              { label: t("system.appVersion"), value: s.build.version ?? unknown },
              { label: t("system.commit"), value: s.build.commit ? <span className="font-mono">{s.build.commit}</span> : unknown },
              { label: "Node.js", value: s.build.nodeVersion },
              { label: "APP_URL", value: <span className="font-mono text-xs">{s.appUrl}</span> },
              {
                label: t("system.openErrors"),
                value: (
                  <Link href={OPS_ROUTES.errors} className="underline underline-offset-4">
                    {fmtNumber(s.unresolvedErrors, locale)}
                  </Link>
                ),
              },
            ]}
          />
        </StatusCard>
      </div>
    </>
  );
}
