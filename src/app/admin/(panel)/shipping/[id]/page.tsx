import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { ActionButton } from "@/components/admin/commerce/action-button";
import { Panel } from "@/components/admin/commerce/list-parts";
import { formatDateTime } from "@/components/admin/commerce/lib/dates";
import { centsToInput } from "@/components/admin/commerce/lib/forms";
import { requirePermissionPage } from "@/components/admin/commerce/lib/guard";
import { shippingCountryOptions } from "@/components/admin/commerce/lib/shipping";
import { ShippingRateForm } from "@/components/admin/commerce/shipping-rate-form";
import { Badge } from "@/components/ui/badge";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { listShippingRates } from "@/server/checkout";
import { getSettings } from "@/server/settings";
import { deleteShippingRateAction, saveShippingRateAction } from "../actions";
import { can } from "@/lib/permissions";

export const metadata: Metadata = { title: "Versandtarif" };

export default async function AdminShippingEditPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePermissionPage("orders.read");
  const canWrite = can(user.role, "settings.write");
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const rate = (await listShippingRates()).find((row) => row.id === id);
  if (!rate) notFound();
  const settings = await getSettings();

  return (
    <>
      <AdminPageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            {rate.name}
            <Badge tone={rate.active ? "success" : "neutral"} dot>
              {rate.active ? "Aktiv" : "Inaktiv"}
            </Badge>
          </span>
        }
        description={`Angelegt am ${formatDateTime(rate.createdAt)}`}
        breadcrumbs={[{ label: "Versand", href: ADMIN_ROUTES.shipping }, { label: rate.name }]}
      />
      <div className="flex max-w-4xl flex-col gap-6">
        <Panel title="Tarif">
          <fieldset disabled={!canWrite} className="min-w-0">
            {canWrite ? null : <p className="mb-4 text-sm text-muted-foreground">Nur lesend: Änderungen erfordern die Berechtigung settings.write.</p>}
            <ShippingRateForm
              action={saveShippingRateAction}
              countryOptions={shippingCountryOptions(rate.countries)}
              cancelHref={ADMIN_ROUTES.shipping}
              priceHint={settings.tax.pricesIncludeVat ? "inkl. USt." : "netto"}
              values={{
                id: rate.id,
                name: rate.name,
                countries: rate.countries.map((code) => code.toUpperCase()),
                minWeightGrams: String(rate.minWeightGrams),
                maxWeightGrams: rate.maxWeightGrams === null ? "" : String(rate.maxWeightGrams),
                price: centsToInput(rate.priceCents),
                freeAbove: centsToInput(rate.freeAboveCents),
                deliveryDaysMin: String(rate.deliveryDaysMin),
                deliveryDaysMax: String(rate.deliveryDaysMax),
                active: rate.active,
              }}
            />
          </fieldset>
        </Panel>

        <Panel
          title="Tarif löschen"
          description="Bestehende Bestellungen behalten Name und Preis des Tarifs. Um einen Tarif nur vorübergehend auszublenden, genügt es, ihn zu deaktivieren."
        >
          {canWrite ? (
            <ActionButton
              action={deleteShippingRateAction}
              fields={{ id: rate.id }}
              variant="danger"
              confirm={{
                title: `Versandtarif „${rate.name}“ löschen?`,
                description: "Der Tarif wird endgültig gelöscht und im Checkout nicht mehr angeboten. Das lässt sich nicht rückgängig machen.",
                confirmLabel: "Endgültig löschen",
              }}
            >
              Tarif löschen
            </ActionButton>
          ) : (
            <p className="text-sm text-muted-foreground">Für das Löschen fehlt die Berechtigung (settings.write).</p>
          )}
        </Panel>
      </div>
    </>
  );
}
