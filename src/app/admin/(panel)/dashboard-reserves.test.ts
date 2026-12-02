import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadAdminNamespace } from "@/i18n/admin-messages";

const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");

/** Felder, aus denen getCashflow die Ruecklagen-Summe bildet. */
function summedFields(): string[] {
  const line = /const totalCents = ([^;]+);/.exec(read("src/server/cashflow/index.ts"))?.[1] ?? "";
  return line.split("+").map((s) => s.trim()).filter(Boolean).sort();
}

describe("Ruecklagen-Aufschluesselung im Dashboard", () => {
  it("zeigt alle Einzelposten, die in die Summe eingehen (inkl. sentAfterBalanceCents)", () => {
    const page = read("src/app/admin/(panel)/page.tsx");
    const start = page.indexOf("<DataList", page.indexOf('t("money.reserves")'));
    const end = page.indexOf('t("money.reservesTotal")', start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const shown = [...new Set([...page.slice(start, end).matchAll(/cashflow\.reserves\.(\w+Cents)/g)].map((m) => m[1]))].sort();
    expect(summedFields()).toContain("sentAfterBalanceCents");
    expect(shown).toEqual(summedFields());
  });

  it("hat den Text in de und it", async () => {
    const de = (await loadAdminNamespace("de", "dashboard")) as { money: Record<string, string> };
    const it_ = (await loadAdminNamespace("it", "dashboard")) as { money: Record<string, string> };
    expect(de.money.sentAfterBalance).toBeTruthy();
    expect(it_.money.sentAfterBalance).toBeTruthy();
  });
});
