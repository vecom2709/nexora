import type { Metadata } from "next";
import { countryLabel } from "@/components/admin/finance/format";
import { pageSettingsAccess } from "@/components/admin/finance/page-guard";
import { ShopSettingsForm } from "@/components/admin/finance/settings-forms";
import { LOCALE_LABELS } from "@/components/admin/finance/settings-labels";
import { SettingsDenied, SettingsHeader, SettingsPanel } from "@/components/admin/setup/settings-nav";
import { EU_COUNTRIES, SUPPORTED_LOCALES } from "@/lib/countries";
import { getSettings } from "@/server/settings";
import { updateShopSettingsAction } from "./actions";

export const metadata: Metadata = { title: "Einstellungen – Shop" };
export const dynamic = "force-dynamic";

export default async function ShopSettingsPage() {
  const { canWrite } = await pageSettingsAccess();
  if (!canWrite) return <SettingsDenied active="shop" title="Einstellungen" />;
  const { shop } = await getSettings();
  const countries = EU_COUNTRIES.map((code) => ({ value: code, label: countryLabel(code) })).sort((a, b) => a.label.localeCompare(b.label, "de"));
  const locales = SUPPORTED_LOCALES.map((code) => ({ value: code, label: LOCALE_LABELS[code] }));

  return (
    <>
      <SettingsHeader active="shop" title="Einstellungen" description="Name, Sprachen, Kontaktadresse, Lieferländer und Zahlungsfrist des Shops." />
      <SettingsPanel>
        <ShopSettingsForm
          action={updateShopSettingsAction}
          values={{
            name: shop.name,
            defaultLocale: shop.defaultLocale,
            locales: [...shop.locales],
            supportEmail: shop.supportEmail,
            shipToCountries: shop.shipToCountries.map((code) => code.toUpperCase()),
            unpaidOrderTimeoutMinutes: shop.unpaidOrderTimeoutMinutes,
          }}
          locales={locales}
          countries={countries}
        />
      </SettingsPanel>
    </>
  );
}
