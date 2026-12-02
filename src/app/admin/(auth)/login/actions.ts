"use server";

import { redirect } from "next/navigation";
import { formValues, loginFormSchema, totpFormSchema } from "@/components/admin/commerce/lib/forms";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { audit, getClientIp, getCurrentUser, getUserAgent, login, logout, rateLimit, verifyTotp } from "@/server/auth";
import { DomainError } from "@/server/contracts";
import { isBackofficeRole } from "@/lib/permissions";

const WINDOW_SECONDS = 15 * 60;
/**
 * Zusaetzlich zu den Grenzen des Auth-Moduls (je IP und je Konto, dort zaehlt jeder Versuch; Kontosperre nach
 * 8 Fehlversuchen): engeres Limit fuer FEHLGESCHLAGENE Verwaltungsanmeldungen je IP. Erfolgreiche Anmeldungen
 * zaehlen nicht - sonst sperrt ein Buero hinter einer gemeinsamen Adresse sich mit normalen Anmeldungen selbst aus.
 */
const ADMIN_LOGIN_FAILURE_LIMIT_PER_IP = 10;
/** Ohne erkennbare IP teilen sich alle Clients einen Zaehler. */
const ADMIN_LOGIN_FAILURE_LIMIT_UNKNOWN_IP = 60;

function isStaffRole(role: string): boolean {
  return isBackofficeRole(role);
}

/**
 * Zaehlt einen Fehlversuch je IP. Ist das Limit erreicht, ersetzt DomainError("rate_limited") den
 * urspruenglichen Fehler; der Zaehler wird mit der Rate-Limit-API nur im Fehlerpfad erhoeht
 * (die API kennt kein "nur pruefen", deshalb wird vor dem Versuch nichts gezaehlt).
 */
async function countFailedAdminLogin(ip: string): Promise<void> {
  await rateLimit(`admin-login-failed:${ip}`, ip === "unknown" ? ADMIN_LOGIN_FAILURE_LIMIT_UNKNOWN_IP : ADMIN_LOGIN_FAILURE_LIMIT_PER_IP, WINDOW_SECONDS);
}

/**
 * Anmeldung an der Verwaltung. Kundenkonten werden mit derselben Meldung wie falsche Zugangsdaten
 * abgewiesen - die Antwort verraet weder, ob das Konto existiert, noch welche Rolle es hat.
 */
export async function loginAction(_previous: ActionResult<null> | null, formData: FormData): Promise<ActionResult<null>> {
  return runAction(async () => {
    const input = loginFormSchema.parse(formValues(formData, ["email", "password"]));
    const [ip, userAgent] = await Promise.all([getClientIp(), getUserAgent()]);

    let result: Awaited<ReturnType<typeof login>>;
    try {
      result = await login(input.email, input.password, { ip, userAgent });
    } catch (error) {
      // Fehlgeschlagene Anmeldung (falsche Zugangsdaten, gesperrtes Konto, Limit des Auth-Moduls): zaehlen, dann weiterreichen.
      await countFailedAdminLogin(ip);
      throw error;
    }
    const { user, mfaRequired } = result;
    if (!isStaffRole(user.role)) {
      // Die eben ausgestellte Sitzung sofort wieder beenden.
      await logout();
      await audit({ action: "admin.login_denied", entity: "user", entityId: user.id, data: { reason: "role" } });
      await countFailedAdminLogin(ip);
      throw new DomainError("invalid_credentials", "Anmeldung an der Verwaltung abgelehnt.");
    }
    redirect(mfaRequired ? `${ADMIN_ROUTES.login}?step=code` : ADMIN_ROUTES.dashboard);
    return null;
  });
}

/** Zweiter Faktor (TOTP) fuer die laufende, noch unbestaetigte Sitzung. */
export async function totpAction(_previous: ActionResult<null> | null, formData: FormData): Promise<ActionResult<null>> {
  return runAction(async () => {
    const { code } = totpFormSchema.parse(formValues(formData, ["code"]));
    const current = await getCurrentUser();
    if (!current || !isStaffRole(current.role)) throw new DomainError("unauthenticated", "Anmeldung erforderlich.");
    // verifyTotp begrenzt die Versuche selbst (5 in 5 Minuten) und erneuert die Sitzung.
    await verifyTotp(code);
    redirect(ADMIN_ROUTES.dashboard);
    return null;
  });
}

/** Bricht die Zwei-Faktor-Abfrage ab und beendet die unbestaetigte Sitzung. */
export async function cancelLoginAction(_previous: ActionResult<null> | null, _formData: FormData): Promise<ActionResult<null>> {
  return runAction(async () => {
    await logout();
    redirect(ADMIN_ROUTES.login);
    return null;
  });
}
