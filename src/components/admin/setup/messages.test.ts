/**
 * Alle Texte der Bereiche Betrieb, Einrichtung, Benutzer und Einstellungen existieren in Deutsch UND Italienisch:
 * statische Schluessel werden aus dem Quelltext gelesen, berechnete Schluessel hier ausdruecklich aufgezaehlt.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PERMISSIONS } from "@/lib/permissions";
import { COMPANY_FIELD_KEYS, SETUP_GROUPS, SETUP_STEP_KEYS } from "@/server/ops/setup-evaluate";
import { SETTINGS_TAB_KEYS } from "@/components/admin/ops/system/routes";

type Tree = Record<string, unknown>;

function load(locale: "de" | "it", ns: string): Tree {
  return JSON.parse(readFileSync(path.join(process.cwd(), "messages", "admin", locale, `${ns}.json`), "utf8")) as Tree;
}

function has(tree: Tree, key: string): boolean {
  let node: unknown = tree;
  for (const part of key.split(".")) {
    if (!node || typeof node !== "object" || !(part in (node as Tree))) return false;
    node = (node as Tree)[part];
  }
  return typeof node === "string" && node.trim().length > 0;
}

const ROOT = process.cwd();
const P = "src/app/admin/(panel)";

/** Datei -> Namensraum der Variablen t (weitere Uebersetzer heissen anders und werden nicht erfasst). */
const SOURCES: [string, string][] = [
  [`${P}/errors/page.tsx`, "ops"],
  [`${P}/errors/system/page.tsx`, "ops"],
  [`${P}/backups/page.tsx`, "ops"],
  [`${P}/security/page.tsx`, "ops"],
  ["src/components/admin/ops/system/backup-now-form.tsx", "ops"],
  [`${P}/setup/page.tsx`, "setup"],
  [`${P}/users/page.tsx`, "users"],
  ["src/components/admin/ops/system/user-row-actions.tsx", "users"],
  ["src/components/admin/setup/settings-nav.tsx", "settings"],
  ["src/components/admin/setup/settings-forms.tsx", "settings"],
  [`${P}/settings/control/page.tsx`, "settings"],
  [`${P}/settings/pricing/page.tsx`, "settings"],
  [`${P}/settings/reserves/page.tsx`, "settings"],
  [`${P}/settings/notifications/page.tsx`, "settings"],
  [`${P}/settings/marketing/page.tsx`, "settings"],
  [`${P}/settings/compliance/page.tsx`, "settings"],
];

function staticKeys(file: string): string[] {
  const source = readFileSync(path.join(ROOT, file), "utf8");
  return [...source.matchAll(/\bt\("([a-zA-Z0-9_.]+)"/g)].map((m) => m[1]!);
}

const DYNAMIC: Record<string, string[]> = {
  ops: [
    ...["open", "resolved", "all"].map((s) => `errors.status.${s}`),
    ...["warning", "error", "fatal"].map((l) => `errors.level.${l}`),
    ...["running", "succeeded", "failed"].map((s) => `system.backupStatus.${s}`),
    ...["development", "test", "production"].map((e) => `system.env.${e}`),
    ...["worker", "scheduler"].map((s) => `system.source.${s}`),
    ...["database", "files", "full"].map((k) => `backups.kinds.${k}`),
    ...["pglite", "docker", "postgres"].flatMap((v) => [`backups.restore.${v}.title`, `backups.restore.${v}.text`]),
    "backups.nowTextPg",
    "backups.nowTextPglite",
    ...["login_failed", "account_locked", "login_rejected_locked", "login_rejected_deactivated", "totp_failed"].map((e) => `security.events.${e}`),
    ...PERMISSIONS.map((p) => `permissions.${p.replace(".", "_")}`),
    "pagination.page",
    "pagination.current",
    "validation.invalid",
    "validation.confirmAutopilot",
    "validation.dailyAboveMonthly",
    "validation.telegramChat",
    "validation.telegramChatRequired",
    "validation.confirmGpsr",
    "validation.vatNumber",
    "validation.codiceFiscale",
    "validation.postalCode",
    "validation.province",
    ...["required", "email", "amount", "percent", "integer", "tooLong", "choice", "iban", "passwordMismatch"].map((v) => `validation.${v}`),
    ...["invalid", "not_https", "localhost", "unreachable"].map((r) => `actionErrors.setup_domain_${r}`),
  ],
  setup: [
    ...SETUP_STEP_KEYS.flatMap((k) => [`steps.${k}.title`, `steps.${k}.done`, `steps.${k}.open`]),
    ...SETUP_GROUPS.map((g) => `groups.${g}`),
    ...COMPANY_FIELD_KEYS.map((f) => `fields.${f}`),
    "regime.forfettario",
    "regime.ordinario",
    "steps.domain.variants.invalid",
    "steps.domain.variants.not_https",
    "steps.domain.variants.localhost",
    "steps.stripe.variants.test",
    "steps.stripe.variants.live",
    "steps.stripe.variants.live_blocked",
    "steps.stripe.variants.missing",
    "steps.email.variants.no_host",
    "steps.email.variants.no_sender",
    "steps.limits.variants.manual",
    "steps.bank.variants.invalid",
    "steps.notifications.variants.telegram",
  ],
  users: [...["pending", "completed", "rejected"].map((s) => `gdpr.statuses.${s}`), ...["export", "erasure"].map((s) => `gdpr.types.${s}`)],
  settings: [
    ...SETTINGS_TAB_KEYS.map((k) => `tabs.${k}`),
    ...["manual", "semi", "autopilot"].map((m) => `control.modes.${m}`),
    ...["purchaseOrders", "sales", "adSpend"].flatMap((k) => [`control.kill.${k}`, `control.kill.${k}Hint`]),
    ...["taxReserveBp", "socialReserveBp", "refundReserveBp", "chargebackReserveBp", "fixedCostsMonthlyCents"].flatMap((k) => [`reserves.${k}`, `reserves.${k}Hint`]),
  ],
};

describe("Verwaltungstexte Betrieb/Einrichtung/Benutzer/Einstellungen", () => {
  const byNamespace = new Map<string, Set<string>>();
  for (const [file, ns] of SOURCES) {
    const set = byNamespace.get(ns) ?? new Set<string>();
    for (const key of staticKeys(file)) set.add(key);
    byNamespace.set(ns, set);
  }
  for (const [ns, keys] of Object.entries(DYNAMIC)) {
    const set = byNamespace.get(ns) ?? new Set<string>();
    for (const key of keys) set.add(key);
    byNamespace.set(ns, set);
  }

  for (const [ns, keys] of byNamespace) {
    it.each(["de", "it"] as const)(`${ns}: alle Schluessel vorhanden (%s)`, (locale) => {
      const tree = load(locale, ns);
      expect(keys.size).toBeGreaterThan(5);
      expect([...keys].filter((key) => !has(tree, key)).sort()).toEqual([]);
    });
  }
});
