"use server";

import { redirect } from "next/navigation";
import { formValues, idField, parseDiscountForm } from "@/components/admin/commerce/lib/forms";
import { permissionAction } from "@/components/admin/commerce/lib/guard";
import { revalidateAdmin } from "@/components/admin/commerce/lib/revalidate";
import type { ActionResult } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { audit } from "@/server/auth";
import { createDiscountCode, deleteDiscountCode, listDiscountCodes, updateDiscountCode } from "@/server/checkout";
import { DomainError } from "@/server/contracts";

type Result = ActionResult<unknown>;

/** Rabattcode anlegen (ohne id) oder aendern (mit id). Prozent wird zu Basispunkten, Festbetrag zu Cent. */
export async function saveDiscountAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return permissionAction("marketing.write", async (actor) => {
    const rawId = formValues(formData, ["id"]).id;
    const input = parseDiscountForm(formData);
    const data = { ...input, startsAt: input.startsAt?.toISOString() ?? null, endsAt: input.endsAt?.toISOString() ?? null };
    if (rawId === "") {
      const code = await createDiscountCode(input);
      await audit({ action: "discount_code.created", entity: "discount_code", entityId: code.id, data, actor });
      revalidateAdmin(ADMIN_ROUTES.discounts);
      redirect(`${ADMIN_ROUTES.discounts}?created=1`);
    }
    const id = idField.parse(rawId);
    const code = await updateDiscountCode(id, input);
    await audit({ action: "discount_code.updated", entity: "discount_code", entityId: code.id, data, actor });
    revalidateAdmin(ADMIN_ROUTES.discounts, `${ADMIN_ROUTES.discounts}/${id}`);
    return null;
  });
}

/** Rabattcode loeschen - Berechtigung marketing.write. Bestellungen behalten den Code als Text. */
export async function deleteDiscountAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return permissionAction("marketing.write", async (actor) => {
    const id = idField.parse(formValues(formData, ["id"]).id);
    const code = (await listDiscountCodes()).find((row) => row.id === id);
    if (!code) throw new DomainError("discount_code_not_found", "Der Rabattcode wurde nicht gefunden.");
    await deleteDiscountCode(id);
    await audit({
      action: "discount_code.deleted",
      entity: "discount_code",
      entityId: id,
      data: { code: code.code, type: code.type, value: code.value, usedCount: code.usedCount },
      actor,
    });
    revalidateAdmin(ADMIN_ROUTES.discounts);
    redirect(`${ADMIN_ROUTES.discounts}?deleted=1`);
  });
}
