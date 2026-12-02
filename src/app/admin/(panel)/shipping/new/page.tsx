import type { Metadata } from "next";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Panel } from "@/components/admin/commerce/list-parts";
import { requirePermissionPage } from "@/components/admin/commerce/lib/guard";
import { shippingCountryOptions } from "@/components/admin/commerce/lib/shipping";
import { ShippingRateForm } from "@/components/admin/commerce/shipping-rate-form";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { getSettings } from "@/server/settings";
import { saveShippingRateAction } from "../actions";

export const metadata: Metadata = { title: "Neuer Versandtarif" };

export default async function AdminShippingNewPage() {
  await requirePermissionPage("settings.write");
  const settings = await getSettings();
  return (
    <>
      <AdminPageHeader
        title="Neuer Versandtarif"
        description="Der Tarif gilt für die gewählten Länder und den angegebenen Gewichtsbereich."
        breadcrumbs={[{ label: "Versand", href: ADMIN_ROUTES.shipping }, { label: "Neuer Tarif" }]}
      />
      <Panel title="Tarif" className="max-w-4xl">
        <ShippingRateForm
          action={saveShippingRateAction}
          countryOptions={shippingCountryOptions()}
          cancelHref={ADMIN_ROUTES.shipping}
          priceHint={settings.tax.pricesIncludeVat ? "inkl. USt." : "netto"}
          values={{
            id: null,
            name: "",
            countries: [],
            minWeightGrams: "0",
            maxWeightGrams: "",
            price: "",
            freeAbove: "",
            deliveryDaysMin: "3",
            deliveryDaysMax: "7",
            active: true,
          }}
        />
      </Panel>
    </>
  );
}
