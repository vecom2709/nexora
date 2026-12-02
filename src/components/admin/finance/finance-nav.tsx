import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { lastDayOfMonth, queryString } from "./format";
import { SubNav, type SubNavItem } from "./parts";

export const FINANCE_ROUTES = {
  overview: ADMIN_ROUTES.finance,
  journal: `${ADMIN_ROUTES.finance}/journal`,
  profitLossCsv: `${ADMIN_ROUTES.finance}/export/profit-loss`,
  journalCsv: `${ADMIN_ROUTES.finance}/journal/export`,
} as const;

const FINANCE_ITEMS: SubNavItem[] = [
  { key: "overview", href: FINANCE_ROUTES.overview, label: "Gewinn und Verlust" },
  { key: "journal", href: FINANCE_ROUTES.journal, label: "Journal" },
];

export function FinanceNav({ active }: { active: "overview" | "journal" }) {
  return <SubNav items={FINANCE_ITEMS} active={active} label="Bereiche der Finanzen" />;
}

export const REPORT_ROUTES = {
  overview: ADMIN_ROUTES.reports,
  oss: `${ADMIN_ROUTES.reports}/oss`,
  corrispettivi: `${ADMIN_ROUTES.reports}/corrispettivi`,
  iva: `${ADMIN_ROUTES.reports}/iva`,
  forfettario: `${ADMIN_ROUTES.reports}/forfettario`,
  exportCsv: (kind: "oss" | "corrispettivi" | "iva" | "forfettario") => `${ADMIN_ROUTES.reports}/export/${kind}`,
} as const;

export type ReportKey = "overview" | "oss" | "corrispettivi" | "iva" | "forfettario";

const REPORT_ITEMS: SubNavItem[] = [
  { key: "overview", href: REPORT_ROUTES.overview, label: "Übersicht" },
  { key: "oss", href: REPORT_ROUTES.oss, label: "OSS-Meldung" },
  { key: "corrispettivi", href: REPORT_ROUTES.corrispettivi, label: "Corrispettivi" },
  { key: "iva", href: REPORT_ROUTES.iva, label: "IVA (ordinario)" },
  { key: "forfettario", href: REPORT_ROUTES.forfettario, label: "Forfettario" },
];

export function ReportsNav({ active }: { active: ReportKey }) {
  return <SubNav items={REPORT_ITEMS} active={active} label="Auswertungen" />;
}

export type PeriodPreset = { label: string; from: string; to: string };

/** Uebliche Zeitraeume relativ zum heutigen Geschaeftstag ("YYYY-MM-DD"). */
export function periodPresets(today: string): PeriodPreset[] {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const pad = (n: number) => String(n).padStart(2, "0");
  const prevMonthYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const quarterStart = Math.floor((month - 1) / 3) * 3 + 1;
  return [
    { label: "Laufender Monat", from: `${year}-${pad(month)}-01`, to: lastDayOfMonth(year, month) },
    { label: "Vormonat", from: `${prevMonthYear}-${pad(prevMonth)}-01`, to: lastDayOfMonth(prevMonthYear, prevMonth) },
    { label: "Laufendes Quartal", from: `${year}-${pad(quarterStart)}-01`, to: lastDayOfMonth(year, quarterStart + 2) },
    { label: "Laufendes Jahr", from: `${year}-01-01`, to: `${year}-12-31` },
    { label: "Vorjahr", from: `${year - 1}-01-01`, to: `${year - 1}-12-31` },
  ];
}

/** Schnellauswahl fuer Zeitraeume als Links; weitere Filter der Seite bleiben ueber `extra` erhalten. */
export function PeriodPresets({
  base,
  today,
  active,
  extra = {},
}: {
  base: string;
  today: string;
  active: { from: string; to: string };
  extra?: Record<string, string | number | undefined>;
}) {
  return (
    <nav aria-label="Zeitraum schnell wählen" className="mb-4">
      <ul className="flex flex-wrap gap-2">
        {periodPresets(today).map((preset) => {
          const current = preset.from === active.from && preset.to === active.to;
          return (
            <li key={preset.label}>
              <Link
                href={`${base}${queryString({ ...extra, from: preset.from, to: preset.to })}`}
                aria-current={current ? "true" : undefined}
                className={buttonVariants({ variant: current ? "secondary" : "outline", size: "sm" })}
              >
                {preset.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
