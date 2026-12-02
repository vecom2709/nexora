import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AddressForm } from "@/components/shop/account/account-forms";
import { requireAccountUser } from "@/components/shop/account/guard";
import { AccountPageHeader } from "@/components/shop/account/parts";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { countryOptions } from "@/components/shop/account/server";
import { Card, CardContent } from "@/components/ui/card";
import { Breadcrumbs } from "@/components/ui/navigation";
import { Link } from "@/i18n/navigation";
import { isLocale } from "@/lib/countries";
import { listAddresses } from "@/server/auth";

type PageProps = { params: Promise<{ locale: string; id: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "account" });
  return { title: t("addresses.editTitle") };
}

/** Adresse bearbeiten. Geladen wird nur aus den Adressen des angemeldeten Kontos - fremde IDs ergeben 404. */
export default async function AccountAddressEditPage({ params }: PageProps) {
  const { locale, id } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);
  const user = await requireAccountUser(locale, ACCOUNT_ROUTES.address(id));

  const address = (await listAddresses(user.id)).find((entry) => entry.id === id);
  if (!address) notFound();

  const [t, tc] = await Promise.all([getTranslations({ locale, namespace: "account" }), getTranslations({ locale, namespace: "common" })]);

  // Liegt das gespeicherte Land ausserhalb der Auswahl, bleibt das Feld leer und muss neu gewaehlt werden.
  const countries = countryOptions(locale);

  return (
    <>
      <Breadcrumbs
        label={tc("a11y.breadcrumb")}
        linkComponent={Link}
        items={[{ label: t("addresses.title"), href: ACCOUNT_ROUTES.addresses }, { label: t("addresses.editTitle") }]}
      />
      <AccountPageHeader title={t("addresses.editTitle")} description={t("addresses.formIntro")} />
      <Card>
        <CardContent className="p-5 sm:p-8">
          <AddressForm
            countries={countries}
            values={{
              id: address.id,
              name: address.name,
              company: address.company ?? "",
              line1: address.line1,
              line2: address.line2 ?? "",
              postalCode: address.postalCode,
              city: address.city,
              province: address.province ?? "",
              country: countries.some((country) => country.value === address.country) ? address.country : "",
              phone: address.phone ?? "",
              vatNumber: address.vatNumber ?? "",
              codiceFiscale: address.codiceFiscale ?? "",
              sdiCode: address.sdiCode ?? "",
              pec: address.pec ?? "",
              isDefault: address.isDefault,
            }}
          />
        </CardContent>
      </Card>
    </>
  );
}
