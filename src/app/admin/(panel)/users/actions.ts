"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { OPS_ACTION, formUuid } from "@/components/admin/ops/server-helpers";
import { V, formText, requiredEmailField, textField } from "@/components/admin/ops/system/form-input";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { BACKOFFICE_ROLES, USER_ROLES } from "@/lib/permissions";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import {
  PASSWORD_MAX_LENGTH,
  createStaffUser,
  deactivateUser,
  eraseUser,
  listGdprRequests,
  randomToken,
  reactivateUser,
  rejectGdprRequest,
  requestPasswordReset,
  requirePermission,
  setUserRole,
} from "@/server/auth";
import { currentIpOrNull, writeAudit } from "@/server/auth/audit";
import { DomainError } from "@/server/contracts";

type Result = ActionResult<unknown>;

/*
 * Benutzerverwaltung mit der Berechtigung users.manage (Eigentuemer und Administratoren).
 * Die Funktionen des Auth-Moduls pruefen zusaetzlich (Rolle owner nur durch den Eigentuemer, letzter Eigentuemer
 * last_owner, letzter Administrator last_admin) und schreiben den Audit-Eintrag in derselben Transaktion.
 */

const createStaffSchema = z
  .object({
    email: requiredEmailField,
    name: textField(120, { required: true }),
    role: z.enum(BACKOFFICE_ROLES, V.choice),
    password: z.string().min(1, V.required).max(PASSWORD_MAX_LENGTH, V.tooLong),
    passwordConfirm: z.string(),
  })
  .superRefine((value, ctx) => {
    if (value.password !== value.passwordConfirm) ctx.addIssue({ code: "custom", path: ["passwordConfirm"], message: V.passwordMismatch });
  });

/** Legt ein Verwaltungskonto mit Startpasswort an (das Passwort gibt der Anlegende auf sicherem Weg weiter). */
export async function createStaffAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    await requirePermission("users.manage");
    const data = createStaffSchema.parse({
      email: formText(formData, "email"),
      name: formText(formData, "name"),
      role: formText(formData, "role"),
      password: formText(formData, "password"),
      passwordConfirm: formText(formData, "passwordConfirm"),
    });
    await createStaffUser({ email: data.email, name: data.name, role: data.role, password: data.password, locale: "it" });
    revalidatePath(ADMIN_ROUTES.users);
  }, OPS_ACTION);
}

const inviteSchema = z.object({
  email: requiredEmailField,
  name: textField(120, { required: true }),
  role: z.enum(BACKOFFICE_ROLES, V.choice),
});

/**
 * Einladung: Das Konto entsteht mit einem zufaelligen, nie angezeigten Passwort; die Person erhaelt per E-Mail
 * einen Link zum Festlegen des eigenen Passworts (Ablauf "Passwort zuruecksetzen", 60 Minuten gueltig).
 * Ohne SMTP wird die Mail nur protokolliert - die Seite weist darauf hin.
 */
export async function inviteStaffAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("users.manage");
    const data = inviteSchema.parse({ email: formText(formData, "email"), name: formText(formData, "name"), role: formText(formData, "role") });
    const ip = await currentIpOrNull();
    const created = await createStaffUser({ email: data.email, name: data.name, role: data.role, password: `${randomToken(32)}Aa1!`, locale: "it" });
    await requestPasswordReset(data.email, { ip });
    await writeAudit({ action: "user.invited", entity: "user", entityId: created.id, data: { role: data.role }, actorId: actor.id, actorEmail: actor.email, ip });
    revalidatePath(ADMIN_ROUTES.users);
    return { email: data.email };
  }, OPS_ACTION);
}

/** Rolle aendern oder deaktivieren wuerde die eigene Sitzung beenden - nur durch ein anderes Konto mit users.manage. */
function assertNotSelf(actorId: string, userId: string): void {
  if (actorId === userId) throw new DomainError("self_action_forbidden");
}

const roleSchema = z.enum(USER_ROLES);

/** Aendert die Rolle; Schutz des letzten Eigentuemers/Administrators und owner-only kommen aus dem Auth-Modul. */
export async function setUserRoleAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("users.manage");
    const id = formUuid(formData, "id", "user_not_found");
    const role = roleSchema.safeParse(formText(formData, "role"));
    if (!role.success) throw new DomainError("validation");
    assertNotSelf(actor.id, id);
    await setUserRole(id, role.data);
    revalidatePath(ADMIN_ROUTES.users);
  }, OPS_ACTION);
}

export async function deactivateUserAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("users.manage");
    const id = formUuid(formData, "id", "user_not_found");
    assertNotSelf(actor.id, id);
    await deactivateUser(id);
    revalidatePath(ADMIN_ROUTES.users);
  }, OPS_ACTION);
}

export async function reactivateUserAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    await requirePermission("users.manage");
    const id = formUuid(formData, "id", "user_not_found");
    await reactivateUser(id);
    revalidatePath(ADMIN_ROUTES.users);
  }, OPS_ACTION);
}

/**
 * Fuehrt einen offenen Loeschantrag aus. Das Konto wird aus dem Antrag ermittelt - vom Formular kommt nur
 * die Antragsnummer, damit nie ein anderes Konto geloescht wird als das, fuer das der Antrag vorliegt.
 */
export async function executeErasureAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    const actor = await requirePermission("users.manage");
    const requestId = formUuid(formData, "requestId", "gdpr_request_not_found");
    const request = (await listGdprRequests({ status: "pending", type: "erasure" })).find((entry) => entry.id === requestId);
    if (!request || !request.userId) throw new DomainError("gdpr_request_not_found");
    assertNotSelf(actor.id, request.userId);
    await eraseUser(request.userId, { actor, note: `Löschantrag ${request.id} durch die Verwaltung ausgeführt` });
    revalidatePath(ADMIN_ROUTES.users);
  }, OPS_ACTION);
}

const rejectSchema = z.object({ note: z.string().trim().min(3, V.required).max(1000, V.tooLong) });

/** Lehnt einen offenen Antrag mit Begruendung ab. */
export async function rejectGdprRequestAction(_: Result | null, formData: FormData): Promise<Result> {
  return runAction(async () => {
    await requirePermission("users.manage");
    const requestId = formUuid(formData, "requestId", "gdpr_request_not_found");
    const { note } = rejectSchema.parse({ note: formText(formData, "note") });
    await rejectGdprRequest(requestId, note);
    revalidatePath(ADMIN_ROUTES.users);
  }, OPS_ACTION);
}
