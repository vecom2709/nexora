import { CircleCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/countries";
import { LOCALE_LABELS } from "./lib/labels";
import { LinkTabs } from "./list-parts";

/** Sprachwahl fuer Uebersetzungen mit Vollstaendigkeitsanzeige je Sprache. */
export function LocaleTabs({
  active,
  hrefFor,
  present,
  defaultLocale,
}: {
  active: Locale;
  /** Adressen je Sprache (vorab berechnet). */
  hrefFor: Record<Locale, string>;
  /** Sprachen, fuer die eine Uebersetzung vorliegt. */
  present: readonly Locale[];
  defaultLocale: Locale;
}) {
  return (
    <LinkTabs
      label="Sprache der Übersetzung"
      active={active}
      tabs={SUPPORTED_LOCALES.map((locale) => ({
        key: locale,
        href: hrefFor[locale],
        label: (
          <>
            {LOCALE_LABELS[locale]}
            {locale === defaultLocale ? <span className="text-xs font-normal text-subtle">Standard</span> : null}
          </>
        ),
        badge: present.includes(locale) ? (
          <>
            <CircleCheck aria-hidden="true" className="size-4 text-success" />
            <span className="sr-only">vorhanden</span>
          </>
        ) : (
          <Badge tone="warning">fehlt</Badge>
        ),
      }))}
    />
  );
}

/** Kompakte Anzeige "3 von 5 Sprachen" fuer Listen und Reiter. */
export function TranslationCount({ present }: { present: number }) {
  const total = SUPPORTED_LOCALES.length;
  return (
    <Badge tone={present >= total ? "success" : present === 0 ? "danger" : "warning"}>
      {present} / {total}
      <span className="sr-only"> Sprachen übersetzt</span>
    </Badge>
  );
}
