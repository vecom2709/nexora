/**
 * Legt ein Verwaltungskonto mit Vollzugriff an oder setzt Rolle und Passwort eines bestehenden Kontos.
 * Rolle: "owner" (Eigentuemer), solange es noch keinen aktiven Eigentuemer gibt - sonst "admin".
 * Ein bestehender Eigentuemer bleibt Eigentuemer. Nur ein Eigentuemer kann in der Verwaltung weitere
 * Eigentuemer ernennen; ohne dieses Skript gaebe es bei einer Neuinstallation keinen.
 *
 *   npm run admin:create                                   (interaktiv, Passwort verdeckt)
 *   ADMIN_EMAIL=... ADMIN_PASSWORD=... npm run admin:create (ohne Rueckfragen, z. B. beim Deployment)
 *   npm run admin:create -- --reset-2fa                    (zusaetzlich TOTP entfernen, z. B. bei verlorenem Geraet)
 *   npm run admin:create -- --admin                        (immer Rolle admin, auch ohne Eigentuemer)
 *
 * Wendet vorher ausstehende Migrationen an. Das Passwort wird nie ausgegeben oder protokolliert.
 */
import "./load-env"; // zuerst: .env laden
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";

const SERVER_CONDITION = "react-server";

/** Servermodule importieren "server-only"; ausserhalb von Next braucht Node dafuer die Bedingung react-server. */
function hasServerCondition(): boolean {
  const flags = [...process.execArgv, ...(process.env.NODE_OPTIONS ?? "").split(/\s+/)];
  return flags.some(
    (flag, i) =>
      flag === `--conditions=${SERVER_CONDITION}` ||
      flag === `-C=${SERVER_CONDITION}` ||
      ((flag === "--conditions" || flag === "-C") && flags[i + 1] === SERVER_CONDITION),
  );
}

function rerunWithServerCondition(): never {
  const result = spawnSync(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
    stdio: "inherit",
    env: { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --conditions=${SERVER_CONDITION}`.trim() },
  });
  if (result.error) {
    console.error(`Neustart mit --conditions=${SERVER_CONDITION} fehlgeschlagen: ${result.error.message}`);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

/** Liest eine Zeile, ohne die Eingabe auf dem Terminal anzuzeigen. */
function askHidden(question: string): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk: Buffer | string, _encoding, callback) {
      if (!muted) process.stdout.write(chunk);
      callback();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY === true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
    muted = true;
  });
}

async function readCredentials(): Promise<{ email: string; password: string }> {
  const envEmail = process.env.ADMIN_EMAIL?.trim();
  const envPassword = process.env.ADMIN_PASSWORD;
  if (envEmail && envPassword) return { email: envEmail, password: envPassword };
  if (envEmail || envPassword) {
    throw new Error("ADMIN_EMAIL und ADMIN_PASSWORD muessen gemeinsam gesetzt sein.");
  }
  if (!process.stdin.isTTY) {
    throw new Error("Kein Terminal vorhanden: ADMIN_EMAIL und ADMIN_PASSWORD als Umgebungsvariablen setzen.");
  }
  const email = await ask("E-Mail-Adresse des Administrators: ");
  const password = await askHidden("Passwort (mindestens 12 Zeichen, Eingabe verdeckt): ");
  const repeat = await askHidden("Passwort wiederholen: ");
  if (password !== repeat) throw new Error("Die Passwoerter stimmen nicht ueberein.");
  return { email, password };
}

async function main(): Promise<void> {
  const resetTwoFactor = process.argv.includes("--reset-2fa");
  const forceAdmin = process.argv.includes("--admin");
  const { email: rawEmail, password } = await readCredentials();

  const { and, eq, isNull, lt, or } = await import("drizzle-orm");
  const { closeDb, getDb } = await import("../src/db/index");
  const { runMigrations } = await import("../src/db/migrate");
  const { sessions, users } = await import("../src/db/schema");
  const { DomainError } = await import("../src/server/contracts");
  const { writeAudit } = await import("../src/server/auth/audit");
  const { assertPasswordPolicy, hashPassword } = await import("../src/server/auth/password");
  const { emailEquals, emailSchema } = await import("../src/server/auth/shared");

  try {
    const parsedEmail = emailSchema.safeParse(rawEmail);
    if (!parsedEmail.success) throw new Error("Die E-Mail-Adresse ist ungueltig.");
    const email = parsedEmail.data;
    try {
      assertPasswordPolicy(password, { email, role: "admin" });
    } catch (err) {
      if (err instanceof DomainError) throw new Error(err.message);
      throw err;
    }

    await runMigrations();
    const db = await getDb();
    const passwordHash = await hashPassword(password);
    const now = new Date();

    const outcome = await db.transaction(async (tx) => {
      const activeOwner = (
        await tx
          .select({ id: users.id })
          .from(users)
          .where(
            and(
              eq(users.role, "owner"),
              isNull(users.deletedAt),
              or(isNull(users.lockedUntil), lt(users.lockedUntil, new Date("9999-12-31T00:00:00.000Z"))),
            ),
          )
          .limit(1)
      )[0];
      const existing = (await tx.select().from(users).where(emailEquals(email)).limit(1))[0];
      const role: "owner" | "admin" = existing?.role === "owner" || (!forceAdmin && !activeOwner) ? "owner" : "admin";
      if (existing) {
        if (existing.deletedAt !== null) throw new Error("Dieses Konto wurde geloescht und kann nicht wiederverwendet werden.");
        await tx
          .update(users)
          .set({
            passwordHash,
            role,
            failedLogins: 0,
            lockedUntil: null,
            emailVerifiedAt: existing.emailVerifiedAt ?? now,
            updatedAt: now,
            ...(resetTwoFactor ? { totpSecretEncrypted: null, totpEnabledAt: null } : {}),
          })
          .where(eq(users.id, existing.id));
        // Passwort und Rolle haben sich geaendert: bestehende Sitzungen gelten nicht weiter.
        await tx.delete(sessions).where(eq(sessions.userId, existing.id));
        await writeAudit(
          { action: "user.admin_set_by_cli", entity: "user", entityId: existing.id, data: { previousRole: existing.role, role, twoFactorReset: resetTwoFactor } },
          tx,
        );
        return { created: false, role, twoFactor: existing.totpEnabledAt !== null && !resetTwoFactor };
      }
      const created = (await tx.insert(users).values({ email, passwordHash, role, emailVerifiedAt: now }).returning({ id: users.id }))[0];
      if (!created) throw new Error("Das Konto konnte nicht angelegt werden.");
      await writeAudit({ action: "user.admin_created_by_cli", entity: "user", entityId: created.id, data: { role } }, tx);
      return { created: true, role, twoFactor: false };
    });

    const roleName = outcome.role === "owner" ? "Eigentuemer" : "Administrator";
    console.log(outcome.created ? `${roleName} ${email} wurde angelegt.` : `Konto ${email} ist jetzt ${roleName}; das Passwort wurde neu gesetzt.`);
    if (!outcome.twoFactor) console.log("Empfehlung: nach der ersten Anmeldung die Zwei-Faktor-Anmeldung (TOTP) aktivieren.");
  } finally {
    await closeDb();
  }
}

if (!hasServerCondition()) rerunWithServerCondition();

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : "Unbekannter Fehler.");
  process.exit(1);
});
