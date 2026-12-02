import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/ui/cn";
import type { Tone } from "@/lib/ui/status";
import { REGIME_LABELS, labelOf, money, ratio } from "./format";
import { Meter } from "./parts";
import { thresholdLevel, type ThresholdLevel } from "./threshold";

/** Auswahl der letzten Jahre fuer Jahresfilter (laufendes Jahr zuerst); ein abweichend gewaehltes Jahr bleibt waehlbar. */
export function yearOptions(currentYear: number, selected: number, span = 6): { value: string; label: string }[] {
  const years = Array.from({ length: span }, (_, index) => currentYear - index);
  if (!years.includes(selected)) years.push(selected);
  return years.sort((a, b) => b - a).map((year) => ({ value: String(year), label: String(year) }));
}

/** Hinweis, ob eine Auswertung zum eingestellten Steuerregime gehoert. */
export function RegimeNotice({ regime, relevant, children }: { regime: string; relevant: boolean; children: ReactNode }) {
  return (
    <Alert tone={relevant ? "info" : "warning"} className="mb-6" title={relevant ? `Gehört zu Ihrem Regime (${labelOf(REGIME_LABELS, regime)})` : `Nur zur Information – eingestellt ist das ${labelOf(REGIME_LABELS, regime)}`}>
      {children}
    </Alert>
  );
}

export type ReportCardProps = {
  href: string;
  title: string;
  description: string;
  /** true: gehoert zum eingestellten Regime bzw. zur aktuellen Lage und wird hervorgehoben. */
  relevant: boolean;
  relevanceLabel: string;
  children?: ReactNode;
};

/** Kachel einer Auswertung auf der Uebersicht; passende Auswertungen sind hervorgehoben, die uebrigen zurueckgenommen. */
export function ReportCard({ href, title, description, relevant, relevanceLabel, children }: ReportCardProps) {
  return (
    <article
      className={cn(
        "flex flex-col gap-4 rounded-xl border bg-surface p-5 shadow-xs",
        relevant ? "border-accent/50 ring-1 ring-accent/20" : "border-border opacity-80",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-base font-semibold text-foreground">{title}</h2>
        <Badge tone={relevant ? "accent" : "neutral"}>{relevanceLabel}</Badge>
      </div>
      <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
      {children ? <div className="text-sm text-foreground">{children}</div> : null}
      <Link href={href} className="mt-auto inline-flex items-center gap-1.5 self-start rounded-xs text-sm font-medium text-accent underline-offset-4 hover:underline">
        Auswertung öffnen
        <ArrowRight aria-hidden="true" className="size-4" />
      </Link>
    </article>
  );
}

export { thresholdLevel, type ThresholdLevel };

const THRESHOLD_TONE: Record<ThresholdLevel, Tone> = { registered: "info", ok: "success", approaching: "warning", reached: "danger" };

/** Stand der 10.000-EUR-Schwelle fuer EU-Fernverkaeufe an Privatkunden samt Handlungsempfehlung. */
export function CrossBorderThreshold({
  year,
  turnoverCents,
  thresholdCents,
  ossRegistered,
  settingsHref,
}: {
  year: number;
  turnoverCents: number;
  thresholdCents: number;
  ossRegistered: boolean;
  settingsHref: string;
}) {
  const level = thresholdLevel(turnoverCents, thresholdCents, ossRegistered);
  const utilizationBp = thresholdCents > 0 ? Math.round((turnoverCents / thresholdCents) * 10_000) : 10_000;
  const remaining = Math.max(0, thresholdCents - turnoverCents);

  return (
    <section aria-labelledby="threshold-title" className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-5 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 id="threshold-title" className="text-base font-semibold text-foreground">
            EU-Fernverkaufsschwelle {year}
          </h2>
          <p className="max-w-prose-wide text-sm text-muted-foreground">
            Nettoumsatz der Lieferungen an Privatkunden in anderen EU-Staaten im Kalenderjahr. Maßgeblich ist zusätzlich das Vorjahr: Wurde die
            Schwelle dort überschritten, gilt das Bestimmungslandprinzip von Jahresbeginn an.
          </p>
        </div>
        <Badge tone={THRESHOLD_TONE[level]}>
          {level === "registered" ? "OSS registriert" : level === "ok" ? "Unter der Schwelle" : level === "approaching" ? "Schwelle nähert sich" : "Schwelle erreicht"}
        </Badge>
      </div>

      <Meter
        label="Auslastung der Schwelle"
        valueBp={utilizationBp}
        tone={level === "registered" ? "info" : THRESHOLD_TONE[level]}
        valueText={`${money(turnoverCents)} von ${money(thresholdCents)} (${ratio(turnoverCents, thresholdCents)})`}
        markers={[{ atBp: 8000, label: "Warnstufe" }]}
      />

      {level === "registered" ? (
        <Alert tone="info" title="OSS-Registrierung ist in den Einstellungen hinterlegt">
          Fernverkäufe an Privatkunden werden mit der IVA des Bestimmungslands berechnet und über die OSS-Quartalsmeldung erklärt – unabhängig vom
          Stand der Schwelle.
        </Alert>
      ) : level === "ok" ? (
        <Alert tone="success" title={`Noch ${money(remaining)} bis zur Schwelle`}>
          Unterhalb der Schwelle bleiben Fernverkäufe an Privatkunden in Italien steuerbar. Es besteht kein Handlungsbedarf.
        </Alert>
      ) : level === "approaching" ? (
        <Alert
          tone="warning"
          title={`Nur noch ${money(remaining)} bis zur Schwelle – OSS-Registrierung jetzt vorbereiten`}
          action={
            <Link href={settingsHref} className="text-sm font-medium text-foreground underline underline-offset-4">
              Zu den Steuereinstellungen
            </Link>
          }
        >
          Ab dem Umsatz, mit dem die Schwelle überschritten wird, ist die IVA des Bestimmungslands geschuldet. Empfehlung: Registrierung zum OSS
          (Sportello Unico, „regime OSS UE“) im Portal der Agenzia delle Entrate rechtzeitig beantragen, mit der Steuerberatung abstimmen und
          danach in den Einstellungen „OSS registriert“ aktivieren. Der Shop rechnet ab Erreichen der Schwelle von selbst mit dem
          Bestimmungslandprinzip.
        </Alert>
      ) : (
        <Alert
          tone="danger"
          title="Schwelle erreicht – OSS-Registrierung erforderlich"
          action={
            <Link href={settingsHref} className="text-sm font-medium text-foreground underline underline-offset-4">
              Zu den Steuereinstellungen
            </Link>
          }
        >
          Der Shop berechnet Fernverkäufe an Privatkunden bereits mit der IVA des Bestimmungslands. Ohne OSS-Registrierung müssten Sie sich in
          jedem Bestimmungsland einzeln steuerlich registrieren. Bitte die OSS-Registrierung im Portal der Agenzia delle Entrate umgehend
          veranlassen (die Regelung gilt grundsätzlich ab dem Quartal nach der Anmeldung; für den ersten Umsatz gibt es eine kurze
          Nachmeldefrist), die Einzelheiten mit der Steuerberatung klären und anschließend „OSS registriert“ in den Einstellungen aktivieren.
        </Alert>
      )}
    </section>
  );
}
