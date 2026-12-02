import type { Metadata } from "next";
import { PasswordForm, RevokeOtherSessionsForm, RevokeSessionForm, TotpPanel } from "@/components/admin/finance/account-forms";
import { formatDateTime } from "@/components/admin/finance/format";
import { pageBackoffice } from "@/components/admin/finance/page-guard";
import { Section } from "@/components/admin/finance/parts";
import { SettingsHeader, SettingsPanel } from "@/components/admin/setup/settings-nav";
import { Badge } from "@/components/ui/badge";
import { DataList } from "@/components/ui/data-display";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PASSWORD_MIN_LENGTH_STAFF, listSessions } from "@/server/auth";
import { beginTotpAction, changePasswordAction, confirmTotpAction, disableTotpAction, revokeOtherSessionsAction, revokeSessionAction } from "./actions";

export const metadata: Metadata = { title: "Einstellungen – Mein Konto" };
export const dynamic = "force-dynamic";

const ROLE_LABELS: Record<string, string> = { admin: "Administrator", staff: "Mitarbeiter", customer: "Kunde" };

/** Grobe, lesbare Beschreibung des Geraets aus dem User-Agent; der Rohwert steht als Titel am Eintrag. */
function describeDevice(userAgent: string | null): string {
  if (!userAgent) return "Unbekanntes Gerät";
  const browser = /Edg\//.test(userAgent)
    ? "Edge"
    : /OPR\/|Opera/.test(userAgent)
      ? "Opera"
      : /Firefox\//.test(userAgent)
        ? "Firefox"
        : /Chrome\//.test(userAgent)
          ? "Chrome"
          : /Safari\//.test(userAgent)
            ? "Safari"
            : null;
  const system = /Windows/.test(userAgent)
    ? "Windows"
    : /Android/.test(userAgent)
      ? "Android"
      : /iPhone|iPad|iPod/.test(userAgent)
        ? "iOS"
        : /Mac OS X|Macintosh/.test(userAgent)
          ? "macOS"
          : /Linux/.test(userAgent)
            ? "Linux"
            : null;
  if (browser && system) return `${browser} unter ${system}`;
  return browser ?? system ?? "Unbekanntes Gerät";
}

/** Mein Konto steht allen Verwaltungskonten offen - es betrifft nur den angemeldeten Benutzer. */
export default async function AccountSettingsPage() {
  const user = await pageBackoffice();
  const sessions = await listSessions(user.id);
  const others = sessions.filter((session) => !session.current).length;

  return (
    <>
      <SettingsHeader active="account" title="Mein Konto" description="Passwort, Zwei-Faktor-Anmeldung und angemeldete Geräte Ihres Verwaltungskontos." />
      <div className="flex flex-col gap-8">
        <Section title="Konto">
          <DataList
            className="rounded-xl border border-border bg-surface px-5 shadow-xs"
            items={[
              { label: "Name", value: user.name?.trim() || "–" },
              { label: "E-Mail", value: user.email },
              { label: "Rolle", value: ROLE_LABELS[user.role] ?? user.role },
              {
                label: "Zwei-Faktor-Anmeldung",
                value: <Badge tone={user.mfaEnabled ? "success" : "warning"}>{user.mfaEnabled ? "Aktiv" : "Nicht aktiv"}</Badge>,
              },
            ]}
          />
        </Section>

        <Section title="Passwort ändern" description="Nach der Änderung werden alle anderen Sitzungen dieses Kontos beendet; diese Sitzung bleibt bestehen.">
          <SettingsPanel>
            <PasswordForm action={changePasswordAction} minLength={PASSWORD_MIN_LENGTH_STAFF} />
          </SettingsPanel>
        </Section>

        <Section title="Zwei-Faktor-Anmeldung" description="Zeitbasierte Einmalcodes (TOTP) aus einer Authenticator-App als zweiter Faktor neben dem Passwort.">
          <SettingsPanel>
            <TotpPanel enabled={user.mfaEnabled} beginAction={beginTotpAction} confirmAction={confirmTotpAction} disableAction={disableTotpAction} />
          </SettingsPanel>
        </Section>

        <Section
          title="Angemeldete Geräte"
          description="Aktive Sitzungen dieses Kontos. Beenden Sie Sitzungen, die Sie nicht zuordnen können, und ändern Sie danach das Passwort."
          actions={<RevokeOtherSessionsForm action={revokeOtherSessionsAction} disabled={others === 0} />}
        >
          {sessions.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-5 py-8 text-center text-sm text-muted-foreground">Es sind keine aktiven Sitzungen gespeichert.</p>
          ) : (
            <Table label="Aktive Sitzungen">
              <TableHeader>
                <TableRow>
                  <TableHead>Gerät</TableHead>
                  <TableHead>IP-Adresse</TableHead>
                  <TableHead>Angemeldet seit</TableHead>
                  <TableHead>Läuft ab</TableHead>
                  <TableHead>Zweiter Faktor</TableHead>
                  <TableHead>
                    <span className="sr-only">Aktionen</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sessions.map((session) => (
                  <TableRow key={session.id}>
                    <TableCell>
                      <span className="flex flex-wrap items-center gap-2 font-medium" title={session.userAgent ?? undefined}>
                        {describeDevice(session.userAgent)}
                        {session.current ? <Badge tone="accent">Diese Sitzung</Badge> : null}
                      </span>
                    </TableCell>
                    <TableCell className="font-mono text-xs">{session.ip ?? "–"}</TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{formatDateTime(session.createdAt)}</TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{formatDateTime(session.expiresAt)}</TableCell>
                    <TableCell>{session.mfaVerified ? "Bestätigt" : "–"}</TableCell>
                    <TableCell align="right">
                      {session.current ? (
                        <span className="text-sm text-muted-foreground">Abmelden über das Benutzermenü</span>
                      ) : (
                        <RevokeSessionForm
                          action={revokeSessionAction}
                          sessionId={session.id}
                          label={`Sitzung ${describeDevice(session.userAgent)} vom ${formatDateTime(session.createdAt)} beenden`}
                        />
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>
      </div>
    </>
  );
}
