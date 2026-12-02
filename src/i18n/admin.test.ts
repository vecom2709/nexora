import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  user: null as null | { adminLocale: "de" | "it" | null },
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (h.jar.has(name) ? { name, value: h.jar.get(name) } : undefined) }),
}));
vi.mock("@/server/auth", () => ({ getCurrentUser: async () => h.user }));

import { ROLE_PERMISSIONS } from "@/lib/permissions";
import type { MessageTree } from "./namespaces";
import { ADMIN_LOCALES, isAdminNamespace, loadAdminMessages, loadAdminNamespace } from "./admin-messages";
import { getAdminLocale, getAdminTranslations } from "./admin";
import { ADMIN_LOCALE_COOKIE } from "@/server/auth/admin-locale";

const ADMIN_DIR = path.join(process.cwd(), "messages", "admin");

function flatten(tree: MessageTree, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(tree)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out[full] = value;
    else Object.assign(out, flatten(value, full));
  }
  return out;
}

/** ICU-Platzhalter auf oberster Ebene, z. B. "{count, plural, ...}" -> count. */
function placeholders(message: string): string[] {
  const names = new Set<string>();
  let depth = 0;
  for (let i = 0; i < message.length; i++) {
    const char = message[i];
    if (char === "{") {
      if (depth === 0) {
        const name = /^\s*([A-Za-z0-9_]+)/.exec(message.slice(i + 1))?.[1];
        if (name) names.add(name);
      }
      depth++;
    } else if (char === "}") depth--;
  }
  return [...names].sort();
}

function namespaceFiles(locale: string): string[] {
  const dir = path.join(ADMIN_DIR, locale);
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")).sort() : [];
}

function readTree(locale: string, file: string): MessageTree {
  return JSON.parse(readFileSync(path.join(ADMIN_DIR, locale, file), "utf8")) as MessageTree;
}

beforeEach(() => {
  h.jar.clear();
  h.user = null;
});

describe("Texte der Verwaltung (messages/admin)", () => {
  it("es gibt genau die Sprachordner de und it mit denselben Namensraeumen", () => {
    expect(readdirSync(ADMIN_DIR).sort()).toEqual([...ADMIN_LOCALES].sort());
    expect(namespaceFiles("de")).toEqual(namespaceFiles("it"));
    expect(namespaceFiles("de")).toContain("common.json");
    for (const file of namespaceFiles("de")) expect(isAdminNamespace(file.replace(/\.json$/, "")), file).toBe(true);
  });

  it.each(namespaceFiles("de"))("%s: de und it haben identische Schluessel, gleiche Platzhalter und keine leeren Texte", (file) => {
    const de = flatten(readTree("de", file));
    const it_ = flatten(readTree("it", file));
    expect(Object.keys(it_).sort()).toEqual(Object.keys(de).sort());
    for (const [key, text] of Object.entries(de)) {
      expect(text.trim().length, `de ${key}`).toBeGreaterThan(0);
      expect((it_[key] ?? "").trim().length, `it ${key}`).toBeGreaterThan(0);
      expect(placeholders(it_[key] ?? ""), key).toEqual(placeholders(text));
    }
  });

  it("common enthaelt Navigation, Buttons, Status und alle Rollen", () => {
    const common = flatten(readTree("de", "common.json"));
    for (const role of Object.keys(ROLE_PERMISSIONS)) expect(common[`roles.${role}`], role).toBeTruthy();
    for (const key of ["nav.dashboard", "actions.save", "status.unknown", "status.notConnected", "locale.de", "locale.it"]) {
      expect(common[key], key).toBeTruthy();
    }
  });

  it("laedt Namensraeume mit deutschem Rueckfall und lehnt Pfade ab", async () => {
    const it_ = await loadAdminMessages("it", ["common", "gibt-es-nicht"]);
    expect(flatten(it_.common ?? {})["actions.save"]).toBe("Salva");
    expect(it_["gibt-es-nicht"]).toEqual({});
    await expect(loadAdminNamespace("de", "../de/common")).rejects.toThrow();
    await expect(loadAdminNamespace("fr" as never, "common")).rejects.toThrow();
  });
});

describe("getAdminTranslations / getAdminLocale", () => {
  it("Sprache: Konto vor Cookie vor Deutsch", async () => {
    expect(await getAdminLocale()).toBe("de");
    h.jar.set(ADMIN_LOCALE_COOKIE, "it");
    expect(await getAdminLocale()).toBe("it");
    h.user = { adminLocale: "de" };
    expect(await getAdminLocale()).toBe("de");
    h.user = { adminLocale: null };
    expect(await getAdminLocale()).toBe("it");
    h.jar.set(ADMIN_LOCALE_COOKIE, "xx");
    expect(await getAdminLocale()).toBe("de");
  });

  it("uebersetzt mit ICU-Platzhaltern und liefert bei fehlendem Schluessel den Pfad", async () => {
    h.user = { adminLocale: "it" };
    const t = await getAdminTranslations("common");
    expect(t("actions.save")).toBe("Salva");
    expect(t("pagination.pageOf", { page: 2, pages: 5 })).toBe("Pagina 2 di 5");
    expect(t("pagination.results", { count: 1 })).toBe("1 voce");
    expect(t.has("roles.owner")).toBe(true);
    const de = await getAdminTranslations("common", { locale: "de" });
    expect(de("roles.commercialista")).toBe("Commercialista");
    expect(de("status.unknown")).toBe("unbekannt");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(de("gibt.es.nicht")).toBe("common.gibt.es.nicht");
    warn.mockRestore();
  });
});
