import type { Metadata } from "next";
import Link from "next/link";
import { Check, Minus } from "lucide-react";
import { Section } from "@/components/admin/ops/page-parts";
import { fmtDateTime, fmtNumber } from "@/components/admin/ops/system/format";
import { I18nActionButton } from "@/components/admin/ops/system/i18n-form";
import { OPS_ROUTES } from "@/components/admin/ops/system/routes";
import { adminUiLocale, pagePermission } from "@/components/admin/ops/system/server-i18n";
import { HealthBadge } from "@/components/admin/ops/system/status-parts";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Alert, Badge, EmptyState, Stat, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui";
import { getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { canAssignRole, PERMISSIONS, ROLE_PERMISSIONS, type UserRole } from "@/lib/permissions";
import { listSessions } from "@/server/auth";
import { listBackofficeAccountSecurity, listBackofficeSessions, listFailedLogins } from "@/server/ops";
import { revokeAllSessionsAction, revokeSessionAction } from "./actions";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("ops");
  return { title: t("security.title") };
}

/** Spalten der Rollenuebersicht (staff ist gleichwertig mit support und wird dort mitgenannt). */
const MATRIX_ROLES: UserRole[] = ["owner", "admin", "accounting", "support", "commercialista"];

function shortAgent(agent: string | null): string {
  if (!agent) return "–";
  const browser = /(Edg|Firefox|Chrome|Safari)\/[\d.]+/.exec(agent)?.[0]?.replace("Edg", "Edge") ?? null;
  const os = /(Windows NT [\d.]+|Mac OS X [\d_]+|Android [\d.]+|iPhone OS [\d_]+|Linux)/.exec(agent)?.[0]?.replace(/_/g, ".") ?? null;
  return [browser, os].filter(Boolean).join(" · ") || agent.slice(0, 60);
}

export default async function SecurityPage() {
  const actor = await pagePermission("users.manage");
  const [t, common, locale] = await Promise.all([getAdminTranslations("ops"), getAdminTranslations("common"), adminUiLocale()]);
  const [accounts, sessions, failed, ownSessions] = await Promise.all([listBackofficeAccountSecurity(), listBackofficeSessions(), listFailedLogins({ days: 30 }), listSessions(actor.id)]);
  const currentSessionId = ownSessions.find((s) => s.current)?.id ?? null;
  const active = accounts.filter((a) => a.active);
  const withoutMfa = active.filter((a) => !a.mfaEnabled);
  const roleLabel = (role: string) => (common.has(`roles.${role}`) ? common(`roles.${role}`) : role);

  return (
    <AdminIntlProvider namespaces={["ops"]}>
      <AdminPageHeader title={t("security.title")} description={t("security.description")} />

      {withoutMfa.length > 0 ? (
        <Alert tone="warning" className="mb-6" title={t("security.mfaMissingTitle", { count: withoutMfa.length })}>
          {t("security.mfaMissingText")}{" "}
          <Link href={OPS_ROUTES.settings + "/account"} className="font-medium underline underline-offset-4">
            {t("security.mfaSetupLink")}
          </Link>
        </Alert>
      ) : null}

      <div className="mb-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label={t("security.statAccounts")} value={fmtNumber(active.length, locale)} />
        <Stat label={t("security.statWithMfa")} value={fmtNumber(active.length - withoutMfa.length, locale)} />
        <Stat label={t("security.statSessions")} value={fmtNumber(sessions.length, locale)} />
        <Stat label={t("security.statFailed")} value={fmtNumber(failed.length, locale)} hint={t("security.last30Days")} />
      </div>

      <Section title={t("security.accountsTitle")} description={t("security.accountsText")}>
        {accounts.length === 0 ? (
          <EmptyState title={t("security.noAccounts")} />
        ) : (
          <Table label={t("security.accountsTitle")}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("security.colAccount")}</TableHead>
                <TableHead>{t("security.colRole")}</TableHead>
                <TableHead>{t("security.colMfa")}</TableHead>
                <TableHead align="right">{t("security.colSessions")}</TableHead>
                <TableHead>{t("security.colLastLogin")}</TableHead>
                <TableHead align="right">
                  <span className="sr-only">{t("security.colActions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {accounts.map((account) => {
                const self = account.id === actor.id;
                const manageable = canAssignRole(actor.role, account.role, account.role);
                return (
                  <TableRow key={account.id}>
                    <TableCell className="max-w-72">
                      <div className="font-medium break-all">{account.email}</div>
                      <div className="text-xs text-muted-foreground">
                        {account.name ?? t("security.noName")}
                        {!account.active ? ` · ${t("security.deactivated")}` : ""}
                        {self ? ` · ${t("security.you")}` : ""}
                      </div>
                    </TableCell>
                    <TableCell>{roleLabel(account.role)}</TableCell>
                    <TableCell>
                      <HealthBadge health={account.mfaEnabled ? "ok" : "warning"}>{account.mfaEnabled ? t("security.mfaOn") : t("security.mfaOff")}</HealthBadge>
                    </TableCell>
                    <TableCell align="right" className="tabular-nums">
                      {fmtNumber(account.activeSessions, locale)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{account.lastLoginAt ? fmtDateTime(account.lastLoginAt, locale) : t("security.never")}</TableCell>
                    <TableCell align="right">
                      {manageable && account.activeSessions > 0 ? (
                        <I18nActionButton
                          action={revokeAllSessionsAction}
                          fields={{ userId: account.id }}
                          align="end"
                          variant="ghost"
                          successTemplate={t("security.revokedAll")}
                          confirm={{
                            title: self ? t("security.revokeOthersTitle") : t("security.revokeAllTitle", { email: account.email }),
                            description: self ? t("security.revokeOthersText") : t("security.revokeAllText"),
                            confirmLabel: t("security.revokeAll"),
                            cancelLabel: common("actions.cancel"),
                          }}
                        >
                          {self ? t("security.revokeOthers") : t("security.revokeAll")}
                        </I18nActionButton>
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Section>

      <Section title={t("security.sessionsTitle")} description={t("security.sessionsText")} className="mt-6">
        {sessions.length === 0 ? (
          <EmptyState title={t("security.noSessions")} />
        ) : (
          <Table label={t("security.sessionsTitle")}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("security.colAccount")}</TableHead>
                <TableHead>{t("security.colSince")}</TableHead>
                <TableHead>{t("security.colExpires")}</TableHead>
                <TableHead>{t("security.colIp")}</TableHead>
                <TableHead>{t("security.colDevice")}</TableHead>
                <TableHead>{t("security.colMfaVerified")}</TableHead>
                <TableHead align="right">
                  <span className="sr-only">{t("security.colActions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sessions.map((session) => {
                const current = session.id === currentSessionId;
                return (
                  <TableRow key={session.id}>
                    <TableCell className="max-w-64">
                      <div className="break-all">{session.email}</div>
                      <div className="text-xs text-muted-foreground">{roleLabel(session.role)}</div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{fmtDateTime(session.createdAt, locale)}</TableCell>
                    <TableCell className="whitespace-nowrap">{fmtDateTime(session.expiresAt, locale)}</TableCell>
                    <TableCell className="font-mono text-xs">{session.ip ?? common("status.unknown")}</TableCell>
                    <TableCell className="max-w-56 text-xs">{shortAgent(session.userAgent)}</TableCell>
                    <TableCell>{session.mfaVerified ? common("values.yes") : common("values.no")}</TableCell>
                    <TableCell align="right">
                      {current ? (
                        <Badge tone="info">{t("security.currentSession")}</Badge>
                      ) : canAssignRole(actor.role, session.role, session.role) ? (
                        <I18nActionButton
                          action={revokeSessionAction}
                          fields={{ sessionId: session.id }}
                          align="end"
                          variant="ghost"
                          success={t("security.revoked")}
                          confirm={{ title: t("security.revokeTitle"), description: t("security.revokeText", { email: session.email }), confirmLabel: t("security.revoke"), cancelLabel: common("actions.cancel") }}
                        >
                          {t("security.revoke")}
                        </I18nActionButton>
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Section>

      <Section title={t("security.failedTitle")} description={t("security.failedText")} className="mt-6">
        {failed.length === 0 ? (
          <EmptyState title={t("security.noFailed")} />
        ) : (
          <Table label={t("security.failedTitle")}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("security.colTime")}</TableHead>
                <TableHead>{t("security.colAccount")}</TableHead>
                <TableHead>{t("security.colEvent")}</TableHead>
                <TableHead>{t("security.colIp")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {failed.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell className="whitespace-nowrap">{fmtDateTime(entry.createdAt, locale)}</TableCell>
                  <TableCell className="max-w-64 break-all">{entry.email ?? common("status.unknown")}</TableCell>
                  <TableCell>
                    {t(`security.events.${entry.action.replace("auth.", "")}`)}
                    {entry.failures !== null ? <span className="text-muted-foreground"> · {t("security.failures", { count: entry.failures })}</span> : null}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{entry.ip ?? common("status.unknown")}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <p className="mt-3 text-sm text-muted-foreground">{t("security.failedNote")}</p>
      </Section>

      <Section title={t("security.rolesTitle")} description={t("security.rolesText")} className="mt-6">
        <Table label={t("security.rolesTitle")}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("security.colPermission")}</TableHead>
              {MATRIX_ROLES.map((role) => (
                <TableHead key={role} align="center">
                  {roleLabel(role)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {PERMISSIONS.map((permission) => (
              <TableRow key={permission}>
                <TableCell>
                  <div>{t(`permissions.${permission.replace(".", "_")}`)}</div>
                  <div className="font-mono text-xs text-muted-foreground">{permission}</div>
                </TableCell>
                {MATRIX_ROLES.map((role) => {
                  const allowed = ROLE_PERMISSIONS[role].includes(permission);
                  return (
                    <TableCell key={role} align="center">
                      {allowed ? <Check aria-hidden="true" className="mx-auto size-4 text-success" /> : <Minus aria-hidden="true" className="mx-auto size-4 text-subtle" />}
                      <span className="sr-only">{allowed ? common("values.yes") : common("values.no")}</span>
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="mt-3 text-sm text-muted-foreground">{t("security.rolesNote")}</p>
      </Section>
    </AdminIntlProvider>
  );
}
