import { useTranslations } from "next-intl";
import { countryName } from "@/lib/countries";
import { formatMoney, formatRate } from "@/lib/money";
import { cn } from "@/lib/ui/cn";
import { isDestinationVat, taxNoteKind, vatLines, type TaxBreakdownView } from "./totals";

type TaxNotesProps = {
  treatment: string;
  taxCountry?: string | null;
  breakdown: readonly TaxBreakdownView[];
  locale: string;
  className?: string;
};

/**
 * Steuerhinweis unter dem Gesamtbetrag, passend zur steuerlichen Behandlung:
 * ausgewiesene Umsatzsteuer je Satz, Reverse Charge (Betrag netto) oder kein Steuerausweis (regime forfettario).
 * Wird in der Kasse (Client) und auf der Bestellseite (Server) verwendet.
 */
export function TaxNotes({ treatment, taxCountry, breakdown, locale, className }: TaxNotesProps) {
  const t = useTranslations("checkout");
  const kind = taxNoteKind(treatment);

  if (kind === "reverse_charge") {
    return <p className={cn("text-sm text-muted-foreground", className)}>{t("tax.reverseCharge")}</p>;
  }
  if (kind === "no_vat") {
    return <p className={cn("text-sm text-muted-foreground", className)}>{t("tax.noVat")}</p>;
  }

  const lines = vatLines(breakdown);
  if (lines.length === 0) return null;
  return (
    <div className={cn("flex flex-col gap-1 text-sm text-muted-foreground", className)}>
      <ul className="flex flex-col gap-0.5">
        {lines.map((line) => (
          <li key={line.rateBp} className="flex items-baseline justify-between gap-4 tabular-nums">
            <span>{t("tax.includedVat", { rate: formatRate(line.rateBp, locale) })}</span>
            <span>{formatMoney(line.vatCents, locale)}</span>
          </li>
        ))}
      </ul>
      {isDestinationVat(treatment) && taxCountry ? <p>{t("tax.destinationVat", { country: countryName(taxCountry, locale) })}</p> : null}
    </div>
  );
}
