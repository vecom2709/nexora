import type { Metadata } from "next";
import Link from "next/link";
import { pageSettingsAccess } from "@/components/admin/finance/page-guard";
import { Section } from "@/components/admin/finance/parts";
import { LegalSettingsForm } from "@/components/admin/finance/settings-forms";
import { SETTINGS_ROUTES, SettingsDenied, SettingsHeader, SettingsPanel } from "@/components/admin/setup/settings-nav";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getSettings, type ShopSettings } from "@/server/settings";
import { updateLegalSettingsAction } from "../actions";

export const metadata: Metadata = { title: "Einstellungen – Rechtliches" };
export const dynamic = "force-dynamic";

type Gap = { field: string; label: string; reason: "missing" | "invalid"; hint: string; affects: string[] };

const DOC_LABELS: Record<string, string> = {
  imprint: "Impressum",
  terms: "AGB",
  withdrawal: "Widerrufsbelehrung",
  privacy: "Datenschutzerklärung",
  shippingPayment: "Versand und Zahlung",
};

/** Reiter, in dem die fehlende Angabe gepflegt wird. */
function tabFor(field: string): { href: string; label: string } {
  if (field.startsWith("company.")) return { href: SETTINGS_ROUTES.company, label: "Unternehmen" };
  if (field.startsWith("shop.")) return { href: SETTINGS_ROUTES.shop, label: "Shop" };
  return { href: SETTINGS_ROUTES.legal, label: "Rechtliches" };
}

/**
 * Pruefung der Pflichtangaben aus dem Bereich der Rechtstexte. Das Modul entsteht getrennt von der Verwaltung;
 * fehlt es oder scheitert die Pruefung, zeigt die Seite das an, statt selbst zu scheitern.
 */
async function loadGaps(settings: ShopSettings): Promise<Gap[] | null> {
  try {
    const mod = await import("@/components/shop/legal/completeness");
    return mod.getLegalCompleteness(settings);
  } catch (error) {
    console.error("[settings] Pruefung der Pflichtangaben nicht verfuegbar:", error);
    return null;
  }
}

export default async function LegalSettingsPage() {
  const { canWrite } = await pageSettingsAccess();
  if (!canWrite) return <SettingsDenied active="legal" title="Rechtliches" />;
  const settings = await getSettings();
  const gaps = await loadGaps(settings);

  return (
    <>
      <SettingsHeader
        active="legal"
        title="Rechtliches"
        description="Widerrufsfrist und Zusatztext der Rechtsseiten. Impressum, AGB, Widerrufsbelehrung, Datenschutzerklärung und Versandinformationen werden aus den Stammdaten erzeugt."
      />
      <div className="flex flex-col gap-8">
        <Section title="Pflichtangaben für die Rechtsseiten" description="Fehlende Angaben werden auf den Shop-Seiten weggelassen – es erscheint kein Platzhalter. Vor dem Livegang sollte diese Liste leer sein.">
          {gaps === null ? (
            <Alert tone="warning" title="Die Prüfung der Pflichtangaben ist derzeit nicht verfügbar">
              Die Vollständigkeit konnte nicht geprüft werden. Bitte kontrollieren Sie die Angaben unter „Unternehmen“ und „Shop“ von Hand und wenden Sie
              sich an die technische Betreuung.
            </Alert>
          ) : gaps.length === 0 ? (
            <Alert tone="success" title="Alle Pflichtangaben sind vorhanden">
              Die Stammdaten reichen für Impressum, AGB, Widerrufsbelehrung und Datenschutzerklärung aus. Die inhaltliche Prüfung der Rechtstexte
              durch eine Rechtsberatung ersetzt das nicht.
            </Alert>
          ) : (
            <>
              <Alert tone="danger" title={gaps.length === 1 ? "1 Pflichtangabe fehlt oder ist fehlerhaft" : `${gaps.length} Pflichtangaben fehlen oder sind fehlerhaft`}>
                Solange Angaben fehlen, sind die Rechtsseiten unvollständig – das kann abgemahnt werden und die Widerrufsfrist verlängern.
              </Alert>
              <Table label="Fehlende oder fehlerhafte Pflichtangaben">
                <TableHeader>
                  <TableRow>
                    <TableHead>Angabe</TableHead>
                    <TableHead>Stand</TableHead>
                    <TableHead>Warum sie gebraucht wird</TableHead>
                    <TableHead>Betroffene Seiten</TableHead>
                    <TableHead>Pflegen unter</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {gaps.map((gap) => {
                    const tab = tabFor(gap.field);
                    return (
                      <TableRow key={`${gap.field}-${gap.reason}`}>
                        <TableCell className="font-medium">{gap.label}</TableCell>
                        <TableCell>
                          <Badge tone={gap.reason === "missing" ? "danger" : "warning"}>{gap.reason === "missing" ? "Fehlt" : "Fehlerhaft"}</Badge>
                        </TableCell>
                        <TableCell className="max-w-md text-muted-foreground">{gap.hint}</TableCell>
                        <TableCell>{gap.affects.map((id) => DOC_LABELS[id] ?? id).join(", ")}</TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Link href={tab.href} className="text-accent underline-offset-4 hover:underline">
                            {tab.label}
                          </Link>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </>
          )}
        </Section>

        <Section title="Widerruf und Zusatztext">
          <SettingsPanel>
            <LegalSettingsForm action={updateLegalSettingsAction} values={{ withdrawalDays: settings.legal.withdrawalDays, extraImprint: settings.legal.extraImprint }} />
          </SettingsPanel>
        </Section>
      </div>
    </>
  );
}
