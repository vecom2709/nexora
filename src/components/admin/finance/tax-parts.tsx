import "server-only";
import type { ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { getAdminTranslations, type AdminTranslator } from "@/i18n/admin";
import type { Tone } from "@/lib/ui/status";
import type { TaxEstimate } from "@/server/contracts";
import { moneyIn, type AdminLang } from "./i18n-format";
import { SubNav } from "./parts";

export const TAX_PATHS = {
  overview: "/admin/taxes",
  deadlines: "/admin/taxes/deadlines",
  f24: "/admin/taxes/f24",
  settings: "/admin/taxes/settings",
} as const;

export type TaxTab = keyof typeof TAX_PATHS;

export async function TaxTabs({ active }: { active: TaxTab }) {
  const t = await getAdminTranslations("taxes");
  const items = (Object.keys(TAX_PATHS) as TaxTab[]).map((key) => ({ key, href: TAX_PATHS[key], label: t(`nav.${key}`) }));
  return <SubNav items={items} active={active} label={t("nav.label")} />;
}

/** Hinweis "Arbeitshilfe, keine Steuerberatung, keine Zahlung/Uebermittlung" - auf jeder Seite des Steuerzentrums. */
export async function TaxDisclaimer() {
  const t = await getAdminTranslations("taxes");
  return (
    <Alert tone="warning" className="mb-6">
      {t("disclaimer")}
    </Alert>
  );
}

export const DEADLINE_TONES: Record<string, Tone> = { open: "warning", prepared: "info", paid: "success", skipped: "neutral" };
export const F24_TONES: Record<string, Tone> = { draft: "neutral", approved_by_owner: "info", paid_externally: "success" };

/** Uebersetzt einen Hinweis-Schluessel ("key" oder "key:wert"); unbekannte Texte erscheinen unveraendert. */
export function noteText(t: AdminTranslator, prefix: string, note: string): string {
  if (note.startsWith("source: ")) return note;
  const index = note.indexOf(":");
  const key = index === -1 ? note : note.slice(0, index);
  const value = index === -1 ? "" : note.slice(index + 1);
  const path = `${prefix}.${key}`;
  if (!t.has(path)) return note;
  return t(path, { code: value, year: value, note: value });
}

/** Karte einer Schaetzung (INPS bzw. Steuerruecklage) mit Grundlage, fehlenden Angaben und Hinweisen. */
export function EstimateCard({ title, estimate, t, lang, footer }: { title: string; estimate: TaxEstimate; t: AdminTranslator; lang: AdminLang; footer?: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-5 shadow-xs" aria-label={title}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        <Badge tone="info">{t("estimate")}</Badge>
      </div>
      <p className="text-2xl font-semibold tabular-nums text-foreground">
        {estimate.amountCents === null ? <span className="text-muted-foreground">{t("unknown")}</span> : moneyIn(estimate.amountCents, lang)}
      </p>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
        {estimate.basis.map((b) => (
          <div key={b.label} className="contents">
            <dt className="text-muted-foreground">{t.has(`basis.${b.label}`) ? t(`basis.${b.label}`) : b.label}</dt>
            <dd className="text-right tabular-nums">{b.amountCents === null ? t("unknown") : moneyIn(b.amountCents, lang)}</dd>
          </div>
        ))}
      </dl>
      {estimate.unknown.length > 0 ? (
        <p className="text-sm text-warning">
          {t("overview.missing")}: {estimate.unknown.map((u) => (t.has(`missing.${u.replace(/\./g, "_")}`) ? t(`missing.${u.replace(/\./g, "_")}`) : u)).join(", ")}
        </p>
      ) : null}
      <ul className="flex list-disc flex-col gap-1 pl-5 text-xs text-muted-foreground">
        {estimate.notes.map((n) => (
          <li key={n}>{noteText(t, "notes", n)}</li>
        ))}
      </ul>
      {footer}
    </section>
  );
}
