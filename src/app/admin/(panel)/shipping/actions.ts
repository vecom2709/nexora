"use server";

import { redirect } from "next/navigation";
import { formValues, idField, parseShippingRateForm } from "@/components/admin/commerce/lib/forms";
import { permissionAction } from "@/components/admin/commerce/lib/guard";
import { revalidateAdminAndShop } from "@/components/admin/commerce/lib/revalidate";
import type { ActionResult } from "@/lib/ui/action";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { audit } from "@/server/auth";
import { createShippingRate, deleteShippingRate, listShippingRates, updateShippingRate } from "@/server/checkout";
import { DomainError } from "@/server/contracts";

type Result = ActionResult<unknown>;

/** Versandtarif anlegen (ohne id) oder aendern (mit id). Preise kommen als Dezimalzahl und werden zu Cent. */
export async function saveShippingRateAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return permissionAction("settings.write", async (actor) => {
    const rawId = formValues(formData, ["id"]).id;
    const input = parseShippingRateForm(formData);
    if (rawId === "") {
      const rate = await createShippingRate(input);
      await audit({ action: "shipping_rate.created", entity: "shipping_rate", entityId: rate.id, data: input, actor });
      revalidateAdminAndShop(ADMIN_ROUTES.shipping);
      redirect(`${ADMIN_ROUTES.shipping}?created=1`);
    }
    const id = idField.parse(rawId);
    const rate = await updateShippingRate(id, input);
    await audit({ action: "shipping_rate.updated", entity: "shipping_rate", entityId: rate.id, data: input, actor });
    revalidateAdminAndShop(ADMIN_ROUTES.shipping, `${ADMIN_ROUTES.shipping}/${id}`);
    return null;
  });
}

/** Versandtarif loeschen - Berechtigung settings.write. Bestehende Bestellungen behalten Name und Preis des Tarifs. */
export async function deleteShippingRateAction(_previous: Result | null, formData: FormData): Promise<Result> {
  return permissionAction("settings.write", async (actor) => {
    const id = idField.parse(formValues(formData, ["id"]).id);
    const rate = (await listShippingRates()).find((row) => row.id === id);
    if (!rate) throw new DomainError("shipping_rate_not_found", "Der Versandtarif wurde nicht gefunden.");
    await deleteShippingRate(id);
    await audit({
      action: "shipping_rate.deleted",
      entity: "shipping_rate",
      entityId: id,
      data: { name: rate.name, countries: rate.countries, priceCents: rate.priceCents },
      actor,
    });
    revalidateAdminAndShop(ADMIN_ROUTES.shipping);
    redirect(`${ADMIN_ROUTES.shipping}?deleted=1`);
  });
}
