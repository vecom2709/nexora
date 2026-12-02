import type { Metadata } from "next";
import Link from "next/link";
import { Plus, Truck } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { firstParam } from "@/components/admin/commerce/lib/forms";
import { requirePermissionPage } from "@/components/admin/commerce/lib/guard";
import { deliveryTimeLabel, summarizeCountries } from "@/components/admin/commerce/lib/shipping";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/layout";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatMoney } from "@/lib/money";
import { can } from "@/lib/permissions";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { listShippingRates } from "@/server/checkout";
import { getSettings } from "@/server/settings";

export const metadata: Metadata = { title: "Versand" };

const money = (cents: number) => formatMoney(cents, "de");
const grams = (value: number) => `${value.toLocaleString("de-DE")} g`;

export default async function AdminShippingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePermissionPage("orders.read");
  const canWrite = can(user.role, "settings.write");
  const params = await searchParams;
  const rates = await listShippingRates();
  const settings = await getSettings();
  const activeCount = rates.filter((rate) => rate.active).length;
  const newButton = !canWrite ? undefined : (
    <Link href={`${ADMIN_ROUTES.shipping}/new`} className={buttonVariants({ variant: "primary" })}>
      <Plus aria-hidden="true" className="size-4" />
      Neuer Tarif
    </Link>
  );

  return (
    <>
      <AdminPageHeader
        title="Versand"
        description={`Versandtarife nach Land und Gewicht. Preise verstehen sich ${settings.tax.pricesIncludeVat ? "inklusive Umsatzsteuer" : "netto"} – wie die Artikelpreise.`}
        actions={rates.length > 0 ? newButton : undefined}
      />

      <div className="flex flex-col gap-4">
        {firstParam(params.created) === "1" ? (
          <Alert tone="success" live>
            Der Versandtarif wurde angelegt.
          </Alert>
        ) : null}
        {firstParam(params.deleted) === "1" ? (
          <Alert tone="success" live>
            Der Versandtarif wurde gelöscht.
          </Alert>
        ) : null}
        {rates.length > 0 && activeCount === 0 ? (
          <Alert tone="warning" title="Kein Tarif ist aktiv">
            Ohne aktiven Versandtarif kann im Shop niemand bestellen.
          </Alert>
        ) : null}

        {rates.length === 0 ? (
          <EmptyState
            icon={<Truck />}
            title="Noch keine Versandtarife"
            description="Ohne Versandtarif kann im Shop niemand bestellen. Legen Sie mindestens einen Tarif für die Länder an, in die Sie liefern."
            action={newButton}
          />
        ) : (
          <Table label="Versandtarife">
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Länder</TableHead>
                <TableHead>Gewicht</TableHead>
                <TableHead>Lieferzeit</TableHead>
                <TableHead align="right">Preis</TableHead>
                <TableHead align="right">Frei ab</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rates.map((rate) => (
                <TableRow key={rate.id}>
                  <TableCell>
                    <Link href={`${ADMIN_ROUTES.shipping}/${rate.id}`} className="rounded-xs font-medium text-accent underline-offset-4 hover:underline">
                      {rate.name}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {summarizeCountries(rate.countries)}
                    <span className="sr-only"> ({rate.countries.length} Länder)</span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">
                    {rate.maxWeightGrams === null ? `ab ${grams(rate.minWeightGrams)}` : `${grams(rate.minWeightGrams)} – ${grams(rate.maxWeightGrams)}`}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{deliveryTimeLabel(rate.deliveryDaysMin, rate.deliveryDaysMax)}</TableCell>
                  <TableCell align="right" className="font-medium whitespace-nowrap tabular-nums">
                    {money(rate.priceCents)}
                  </TableCell>
                  <TableCell align="right" className="whitespace-nowrap tabular-nums">
                    {rate.freeAboveCents === null ? "–" : money(rate.freeAboveCents)}
                  </TableCell>
                  <TableCell>
                    <Badge tone={rate.active ? "success" : "neutral"} dot>
                      {rate.active ? "Aktiv" : "Inaktiv"}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </>
  );
}
