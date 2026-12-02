import type { Metadata } from "next";
import { countryLabel } from "@/components/admin/finance/format";
import { pageSettingsAccess } from "@/components/admin/finance/page-guard";
import { CompanySettingsForm } from "@/components/admin/finance/settings-forms";
import { SettingsDenied, SettingsHeader, SettingsPanel } from "@/components/admin/setup/settings-nav";
import { Alert } from "@/components/ui/alert";
import { EU_COUNTRIES } from "@/lib/countries";
import { getSettings } from "@/server/settings";
import { isValidCodiceFiscale, isValidPartitaIva } from "@/server/tax";
import { updateCompanySettingsAction } from "../actions";

export const metadata: Metadata = { title: "Einstellungen – Unternehmen" };
export const dynamic = "force-dynamic";

export default async function CompanySettingsPage() {
  const { canWrite } = await pageSettingsAccess();
  if (!canWrite) return <SettingsDenied active="company" title="Unternehmen" />;
  const { company } = await getSettings();
  const countries = EU_COUNTRIES.map((code) => ({ value: code, label: countryLabel(code) })).sort((a, b) => a.label.localeCompare(b.label, "de"));

  // Was fuer eine elektronische Rechnung (FatturaPA) mindestens vorhanden sein muss.
  const missing: string[] = [];
  if (company.legalName.trim() === "") missing.push("Firma");
  if (!isValidPartitaIva(company.vatNumber)) missing.push(company.vatNumber.trim() === "" ? "Partita IVA" : "gültige Partita IVA");
  if (company.codiceFiscale.trim() !== "" && !isValidCodiceFiscale(company.codiceFiscale)) missing.push("gültiger Codice Fiscale");
  if (company.address.line1.trim() === "") missing.push("Straße und Hausnummer");
  if (!/^\d{5}$/.test(company.address.postalCode.trim())) missing.push("CAP (5 Ziffern)");
  if (company.address.city.trim() === "") missing.push("Ort");
  if (company.address.country.toUpperCase() !== "IT") missing.push("Sitz in Italien");

  return (
    <>
      <SettingsHeader active="company" title="Unternehmen" description="Stammdaten des Verkäufers für Rechnungen, FatturaPA, Impressum und E-Mails." />
      {missing.length > 0 ? (
        <Alert tone="warning" className="mb-6" title="Für elektronische Rechnungen fehlen noch Angaben">
          Ohne diese Angaben kann der Shop kein FatturaPA-XML erzeugen: {missing.join(", ")}. Bestellungen bleiben möglich; das XML lässt sich später
          unter „Rechnungen“ nachträglich erzeugen.
        </Alert>
      ) : null}
      <SettingsPanel>
        <CompanySettingsForm
          action={updateCompanySettingsAction}
          values={{
            legalName: company.legalName,
            vatNumber: company.vatNumber,
            codiceFiscale: company.codiceFiscale,
            line1: company.address.line1,
            postalCode: company.address.postalCode,
            city: company.address.city,
            province: company.address.province,
            country: company.address.country.toUpperCase(),
            pec: company.pec,
            email: company.email,
            phone: company.phone,
            reaNumber: company.reaNumber,
            iban: company.iban,
          }}
          countries={countries}
        />
      </SettingsPanel>
    </>
  );
}
