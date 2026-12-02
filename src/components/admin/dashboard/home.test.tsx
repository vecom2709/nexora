import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { OperationsPanel, QuickLinksPanel, SetupProgressPanel, type SetupProgressView } from "./home-panels";
import { BACKUP_STALE_AFTER_MS, operationsItems, type OperationsSnapshot } from "./home-view";

const ops = (key: string, values?: Record<string, string | number>) => (values ? `${key}(${Object.values(values).join("|")})` : key);
const texts = { ops, formatDate: (d: Date) => d.toISOString(), formatInt: (n: number) => String(n) };
const now = new Date("2026-12-02T10:00:00Z");

const healthy: OperationsSnapshot = {
  unresolvedErrors: 0,
  lastSuccessfulBackupAt: new Date(now.getTime() - 60 * 60 * 1000),
  processing: { lastBeatAt: new Date(now.getTime() - 60 * 1000), source: "worker", fresh: true },
  jobsDue: 2,
};

describe("Betriebskennzahlen der Startseite", () => {
  it("zeigt einen gesunden Betrieb ohne Warnungen", () => {
    const items = operationsItems(healthy, texts, now, { mayBackups: true });
    expect(items.map((i) => i.label)).toEqual(["system.openErrors", "system.lastSuccessfulBackup", "system.processing", "system.jobsDue"]);
    expect(items[0]).toMatchObject({ value: "0", health: "ok", href: ADMIN_ROUTES.errors });
    expect(items[1]).toMatchObject({ health: "ok", href: ADMIN_ROUTES.backups, healthLabel: undefined });
    expect(items[2]).toMatchObject({ health: "ok", healthLabel: "system.processingActive" });
    expect(items[2]?.value).toContain("system.source.worker");
    expect(items[3]).toMatchObject({ value: "2", health: "neutral" });
  });

  it("meldet offene Fehler, fehlende Sicherung und fehlenden Herzschlag als Text statt erfundener Werte", () => {
    const items = operationsItems(
      { unresolvedErrors: 5, lastSuccessfulBackupAt: null, processing: { lastBeatAt: null, source: null, fresh: false }, jobsDue: 0 },
      texts,
      now,
      { mayBackups: false },
    );
    expect(items[0]).toMatchObject({ value: "5", health: "warning" });
    expect(items[1]).toMatchObject({ value: "system.noBackup", health: "danger", healthLabel: "system.backupStale", href: undefined });
    expect(items[2]).toMatchObject({ value: "system.neverSeen", health: "danger", healthLabel: "system.processingStale" });
  });

  it("wertet eine Sicherung aelter als zwei Tage als veraltet", () => {
    const old = { ...healthy, lastSuccessfulBackupAt: new Date(now.getTime() - BACKUP_STALE_AFTER_MS - 1) };
    expect(operationsItems(old, texts, now, { mayBackups: true })[1]?.health).toBe("danger");
  });

  it("nutzt nur vorhandene Texte des Namensraums ops (de und it)", () => {
    for (const locale of ["de", "it"]) {
      const tree = JSON.parse(readFileSync(path.join(process.cwd(), "messages", "admin", locale, "ops.json"), "utf8")) as Record<string, Record<string, unknown>>;
      const used = new Set<string>();
      const record = (key: string) => {
        used.add(key);
        return key;
      };
      operationsItems(healthy, { ...texts, ops: record }, now, { mayBackups: true });
      operationsItems({ ...healthy, lastSuccessfulBackupAt: null, processing: { lastBeatAt: null, source: null, fresh: false } }, { ...texts, ops: record }, now, { mayBackups: true });
      for (const key of used) {
        const value = key.split(".").reduce<unknown>((node, part) => (node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined), tree);
        expect(typeof value, `${locale}: ops.${key}`).toBe("string");
      }
    }
  });
});

describe("Bausteine der Startseite", () => {
  it("Bereiche: Links der Rolle, ohne Eintraege nichts", () => {
    const html = renderToStaticMarkup(<QuickLinksPanel title="Ihre Bereiche" description="d" links={[{ href: ADMIN_ROUTES.finance, label: "Finanzen" }]} />);
    expect(html).toContain('href="/admin/finance"');
    expect(html).toContain("Finanzen");
    expect(renderToStaticMarkup(<QuickLinksPanel title="t" description="d" links={[]} />)).toBe("");
  });

  it("Einrichtung: Fortschritt, offene Pflichtschritte mit Anker und Link zum Installation Center", () => {
    const view: SetupProgressView = {
      title: "Installation Center",
      description: "d",
      progress: "3 von 4",
      percent: 75,
      progressLabel: "Fortschritt 75",
      ready: false,
      readyTitle: "fertig",
      missingTitle: "Es fehlt:",
      missing: [{ key: "stripe", label: "Stripe" }],
      href: ADMIN_ROUTES.setup,
      linkLabel: "Zum Installation Center",
    };
    const html = renderToStaticMarkup(<SetupProgressPanel view={view} />);
    expect(html).toContain('aria-valuenow="75"');
    expect(html).toContain('href="/admin/setup#step-stripe"');
    expect(html).toContain('href="/admin/setup"');
    const ready = renderToStaticMarkup(<SetupProgressPanel view={{ ...view, ready: true, percent: 100, missing: [] }} />);
    expect(ready).toContain("fertig");
    expect(ready).not.toContain("#step-");
  });

  it("Betrieb: Kennzahlen mit Status als Text", () => {
    const html = renderToStaticMarkup(
      <OperationsPanel title="Systemstatus" description="d" items={operationsItems(healthy, texts, now, { mayBackups: true })} links={[{ href: ADMIN_ROUTES.system, label: "Zum Systemstatus" }]} />,
    );
    expect(html).toContain("system.processingActive");
    expect(html).toContain('href="/admin/errors/system"');
    expect(html).toContain('href="/admin/errors"');
  });
});

describe("Texte der Startseite (common.home)", () => {
  it("de und it haben dieselben Schluessel und keine leeren Werte", () => {
    const load = (locale: string) => (JSON.parse(readFileSync(path.join(process.cwd(), "messages", "admin", locale, "common.json"), "utf8")) as { home: Record<string, string> }).home;
    const de = load("de");
    const it = load("it");
    expect(Object.keys(it).sort()).toEqual(Object.keys(de).sort());
    for (const value of [...Object.values(de), ...Object.values(it)]) expect(value.trim()).not.toBe("");
  });
});
