"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { formText } from "@/components/admin/finance/inputs";
import { passwordFormSchema, totpCodeSchema } from "@/components/admin/finance/settings-schemas";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import {
  audit,
  beginTotpEnrollment,
  changePassword,
  confirmTotpEnrollment,
  disableTotp,
  logoutAll,
  requireBackoffice,
  revokeSession,
} from "@/server/auth";
import { DomainError } from "@/server/contracts";

/**
 * Aktionen fuer das eigene Konto. Sie gelten fuer alle Verwaltungskonten (nicht nur Administratoren) und wirken
 * ausschliesslich auf den angemeldeten Benutzer - eine Benutzer-ID aus dem Formular wird nie verwendet.
 */

const ACCOUNT_PATH = `${ADMIN_ROUTES.settings}/account`;

export async function changePasswordAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(
    async () => {
      const actor = await requireBackoffice();
      const input = passwordFormSchema.parse({
        currentPassword: formText(formData, "currentPassword"),
        newPassword: formText(formData, "newPassword"),
        confirmPassword: formText(formData, "confirmPassword"),
      });
      // Das Modul prueft das bisherige Passwort, die Passwortregeln und beendet alle anderen Sitzungen; es protokolliert selbst.
      await changePassword(actor.id, { currentPassword: input.currentPassword, newPassword: input.newPassword });
      revalidatePath(ACCOUNT_PATH);
    },
    { exposeMessage: true },
  );
}

/** Startet die Einrichtung des zweiten Faktors. Geheimnis und URI werden nur dieses eine Mal zurueckgegeben. */
export async function beginTotpAction(
  _prev: ActionResult<{ secret: string; otpauthUri: string }> | null,
  _formData: FormData,
): Promise<ActionResult<{ secret: string; otpauthUri: string }>> {
  return runAction(
    async () => {
      await requireBackoffice();
      return beginTotpEnrollment();
    },
    { exposeMessage: true },
  );
}

export async function confirmTotpAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(
    async () => {
      await requireBackoffice();
      const code = z.object({ code: totpCodeSchema }).parse({ code: formText(formData, "code") }).code;
      await confirmTotpEnrollment(code);
      revalidatePath(ADMIN_ROUTES.dashboard, "layout");
    },
    { exposeMessage: true },
  );
}

export async function disableTotpAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(
    async () => {
      await requireBackoffice();
      const password = z
        .object({ password: z.string().min(1, "Bitte das Passwort eingeben.").max(1000) })
        .parse({ password: formText(formData, "password") }).password;
      await disableTotp(password);
      revalidatePath(ADMIN_ROUTES.dashboard, "layout");
    },
    { exposeMessage: true },
  );
}

/** Beendet eine einzelne eigene Sitzung (ein anderes Geraet). */
export async function revokeSessionAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return runAction(
    async () => {
      const actor = await requireBackoffice();
      const sessionId = z.uuid("Ungültige Sitzung.").parse(formText(formData, "sessionId"));
      // revokeSession loescht nur Sitzungen des angegebenen Benutzers - fremde Sitzungen sind so nicht erreichbar.
      const removed = await revokeSession(actor.id, sessionId);
      if (!removed) throw new DomainError("session_not_found", "Sitzung nicht gefunden");
      await audit({ action: "auth.session_revoked", entity: "session", entityId: sessionId, actor });
      revalidatePath(ACCOUNT_PATH);
    },
    { exposeMessage: true },
  );
}

/** Beendet alle anderen Sitzungen des eigenen Kontos; die aktuelle bleibt bestehen. */
export async function revokeOtherSessionsAction(_prev: ActionResult<{ removed: number }> | null, _formData: FormData): Promise<ActionResult<{ removed: number }>> {
  return runAction(
    async () => {
      const actor = await requireBackoffice();
      const removed = await logoutAll(actor.id, { keepCurrent: true });
      await audit({ action: "auth.other_sessions_revoked", entity: "user", entityId: actor.id, data: { removed }, actor });
      revalidatePath(ACCOUNT_PATH);
      return { removed };
    },
    { exposeMessage: true },
  );
}
