import Link from "next/link";
import { CircleCheck } from "lucide-react";
import { Panel } from "@/components/admin/commerce/list-parts";
import { HealthBadge, ProgressBar } from "@/components/admin/ops/system/status-parts";
import { linkClass } from "./parts";

/**
 * Bausteine der Startseite /admin (Server Components ohne Datenzugriff): Bereiche der Rolle, Einrichtungsfortschritt
 * und Betriebskennzahlen. Die Seite laedt die Daten, prueft die Berechtigung und uebergibt fertige Texte.
 */

export type QuickLink = { href: string; label: string };

/** Alle Bereiche, die die Rolle oeffnen darf (aus der gefilterten Navigation). Damit hat jede Rolle eine sinnvolle Startseite. */
export function QuickLinksPanel({ title, description, links }: { title: string; description: string; links: QuickLink[] }) {
  if (links.length === 0) return null;
  return (
    <Panel title={title} description={description}>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {links.map((link) => (
          <li key={link.href}>
            <Link
              href={link.href}
              className="flex h-11 items-center rounded-lg border border-border px-4 text-sm font-medium text-foreground transition-colors hover:border-accent hover:bg-accent-soft hover:text-accent"
            >
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export type SetupProgressView = {
  title: string;
  description: string;
  /** z. B. "12 von 20 Schritten erledigt". */
  progress: string;
  percent: number;
  progressLabel: string;
  ready: boolean;
  readyTitle: string;
  /** Ueberschrift der offenen Pflichtschritte, z. B. "Es fehlen noch 3 Voraussetzungen:". */
  missingTitle: string;
  missing: { key: string; label: string }[];
  href: string;
  linkLabel: string;
};

/** Fortschritt der Ersteinrichtung (getSetupOverview) mit Link auf das Installation Center. */
export function SetupProgressPanel({ view }: { view: SetupProgressView }) {
  const percent = Math.min(Math.max(Math.round(view.percent), 0), 100);
  return (
    <Panel
      title={view.title}
      description={view.description}
      actions={
        <Link href={view.href} className={`${linkClass} text-sm`}>
          {view.linkLabel}
        </Link>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <p className="text-sm font-medium text-foreground">{view.progress}</p>
          <span className="text-xl font-semibold tabular-nums">{percent} %</span>
        </div>
        <ProgressBar percent={percent} label={view.progressLabel} />
        {view.ready ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <CircleCheck aria-hidden="true" className="size-4 shrink-0 text-success" />
            {view.readyTitle}
          </p>
        ) : view.missing.length > 0 ? (
          <div>
            <p className="text-sm text-foreground">{view.missingTitle}</p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {view.missing.map((step) => (
                <li key={step.key}>
                  <Link
                    href={`${view.href}#step-${step.key}`}
                    className="inline-flex rounded-full border border-danger/40 bg-danger-soft px-3 py-1 text-sm text-danger hover:underline"
                  >
                    {step.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

export type OperationsItem = { label: string; value: string; health: "ok" | "warning" | "danger" | "neutral"; healthLabel?: string; href?: string };

/** Betriebskennzahlen (getOperationsOverview): offene Fehler, letzte Sicherung, Herzschlag der Jobverarbeitung. */
export function OperationsPanel({ title, description, items, links }: { title: string; description: string; items: OperationsItem[]; links: QuickLink[] }) {
  return (
    <Panel title={title} description={description}>
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {items.map((item) => (
          <div key={item.label} className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-border p-4">
            <dt className="text-sm font-medium text-muted-foreground">{item.label}</dt>
            <dd className="flex flex-col items-start gap-2">
              <span className="text-lg leading-tight font-semibold text-foreground tabular-nums">
                {item.href ? (
                  <Link href={item.href} className={linkClass}>
                    {item.value}
                  </Link>
                ) : (
                  item.value
                )}
              </span>
              {item.healthLabel ? <HealthBadge health={item.health}>{item.healthLabel}</HealthBadge> : null}
            </dd>
          </div>
        ))}
      </dl>
      {links.length > 0 ? (
        <p className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          {links.map((link) => (
            <Link key={link.href} href={link.href} className={linkClass}>
              {link.label}
            </Link>
          ))}
        </p>
      ) : null}
    </Panel>
  );
}
