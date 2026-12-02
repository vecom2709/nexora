import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AddressForm } from "@/components/shop/account/account-forms";
import { pageLocale, requireAccountUser } from "@/components/shop/account/guard";
import { AccountPageHeader } from "@/components/shop/account/parts";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { countryOptions } from "@/components/shop/account/server";
import { Card, CardContent } from "@/components/ui/card";
import { Breadcrumbs } from "@/components/ui/navigation";
import { Link } from "@/i18n/navigation";
import { isLocale } from "@/lib/countries";
import { getProfile, listAddresses } from "@/server/auth";

type PageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "account" });
  return { title: t("addresses.newTitle") };
}

/** Neue Adresse anlegen. Der Name ist mit dem Profilnamen vorbelegt; die erste Adresse wird Standardadresse. */
export default async function AccountAddressNewPage({ params }: PageProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const user = await requireAccountUser(locale, ACCOUNT_ROUTES.addressNew);

  const [t, tc, profile, addresses] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    getTranslations({ locale, namespace: "common" }),
    getProfile(user.id),
    listAddresses(user.id),
  ]);

  return (
    <>
      <Breadcrumbs
        label={tc("a11y.breadcrumb")}
        linkComponent={Link}
        items={[{ label: t("addresses.title"), href: ACCOUNT_ROUTES.addresses }, { label: t("addresses.newTitle") }]}
      />
      <AccountPageHeader title={t("addresses.newTitle")} description={t("addresses.formIntro")} />
      <Card>
        <CardContent className="p-5 sm:p-8">
          <AddressForm
            countries={countryOptions(locale)}
            values={{
              name: profile.name ?? "",
              company: "",
              line1: "",
              line2: "",
              postalCode: "",
              city: "",
              province: "",
              country: "",
              phone: "",
              vatNumber: "",
              codiceFiscale: "",
              sdiCode: "",
              pec: "",
              isDefault: addresses.length === 0,
            }}
          />
        </CardContent>
      </Card>
    </>
  );
}
