import type { Metadata } from "next";
import { MapPin, Plus } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AddressCardActions } from "@/components/shop/account/account-forms";
import { firstParam, pageLocale, requireAccountUser } from "@/components/shop/account/guard";
import { AccountPageHeader, AddressBlock } from "@/components/shop/account/parts";
import { ACCOUNT_ROUTES } from "@/components/shop/account/routes";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/layout";
import { Link } from "@/i18n/navigation";
import { isLocale } from "@/lib/countries";
import { listAddresses } from "@/server/auth";

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "account" });
  return { title: t("addresses.title") };
}

/** Adressbuch: anlegen, bearbeiten, loeschen, Standardadresse festlegen. */
export default async function AccountAddressesPage({ params, searchParams }: PageProps) {
  const locale = await pageLocale(params);
  setRequestLocale(locale);
  const user = await requireAccountUser(locale, ACCOUNT_ROUTES.addresses);
  const query = await searchParams;

  const [t, tc, addresses] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    getTranslations({ locale, namespace: "common" }),
    listAddresses(user.id),
  ]);

  return (
    <>
      <AccountPageHeader
        title={t("addresses.title")}
        description={t("addresses.intro")}
        actions={
          addresses.length > 0 ? (
            <Button asChild>
              <Link href={ACCOUNT_ROUTES.addressNew}>
                <Plus aria-hidden="true" className="size-4" />
                {t("addresses.add")}
              </Link>
            </Button>
          ) : null
        }
      />

      {firstParam(query.saved) === "1" ? (
        <Alert tone="success" live>
          {t("addresses.saved")}
        </Alert>
      ) : null}

      {addresses.length === 0 ? (
        <EmptyState
          icon={<MapPin />}
          title={t("addresses.emptyTitle")}
          description={t("addresses.emptyText")}
          action={
            <Button asChild>
              <Link href={ACCOUNT_ROUTES.addressNew}>{t("addresses.add")}</Link>
            </Button>
          }
        />
      ) : (
        <ul className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {addresses.map((address) => {
            const fiscal = [
              address.vatNumber ? { label: t("addresses.fiscal.vatNumber"), value: address.vatNumber } : null,
              address.codiceFiscale ? { label: t("addresses.fiscal.codiceFiscale"), value: address.codiceFiscale } : null,
              address.sdiCode ? { label: t("addresses.fiscal.sdiCode"), value: address.sdiCode } : null,
              address.pec ? { label: t("addresses.fiscal.pec"), value: address.pec } : null,
            ].filter((entry) => entry !== null);
            return (
              <li key={address.id} className="flex">
                <Card className="flex w-full flex-col">
                  <CardContent className="flex flex-1 flex-col gap-3">
                    {address.isDefault ? (
                      <div>
                        <Badge tone="accent">{t("addresses.default")}</Badge>
                      </div>
                    ) : null}
                    <AddressBlock address={address} locale={locale} />
                    {fiscal.length > 0 ? (
                      <dl className="flex flex-col gap-0.5 border-t border-border pt-3 text-sm text-muted-foreground">
                        {fiscal.map((entry) => (
                          <div key={entry.label} className="flex flex-wrap gap-x-2">
                            <dt>{entry.label}:</dt>
                            <dd className="break-all text-foreground">{entry.value}</dd>
                          </div>
                        ))}
                      </dl>
                    ) : null}
                  </CardContent>
                  <CardFooter className="gap-1 px-4 py-3">
                    <Button asChild variant="ghost" size="sm">
                      <Link href={ACCOUNT_ROUTES.address(address.id)} aria-label={t("addresses.editLabel", { name: address.name })}>
                        {tc("actions.edit")}
                      </Link>
                    </Button>
                    <AddressCardActions id={address.id} name={address.name} isDefault={address.isDefault} />
                  </CardFooter>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
