import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Button/SubmitButton haben keinen fest verdrahteten (deutschen) Ladetext mehr. Im Shop (it/de/en/fr/es)
// muss jeder Button mit Ladezustand deshalb ein uebersetztes loadingLabel bekommen.
const roots = ["src/components/shop", "src/app/[locale]"];

function tsxFiles(dir: string): string[] {
  const abs = path.join(process.cwd(), dir);
  return readdirSync(abs).flatMap((name) => {
    const rel = path.join(dir, name);
    if (statSync(path.join(process.cwd(), rel)).isDirectory()) return tsxFiles(rel);
    return name.endsWith(".tsx") ? [rel] : [];
  });
}

/** Oeffnende JSX-Tags genau dieses Namens (bis zum ersten ">" ausserhalb von {...}, auch mehrzeilig). */
function openingTags(source: string, tag: string): string[] {
  const tags: string[] = [];
  const pattern = new RegExp(`<${tag}(?=[\\s>])`, "g");
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    let depth = 0;
    let end = match.index;
    for (; end < source.length; end++) {
      const ch = source[end];
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === ">" && depth === 0) break;
    }
    tags.push(source.slice(match.index, end + 1));
  }
  return tags;
}

/** Alle Buttons mit Ladezustand (SubmitButton laedt immer waehrend der Action). */
function loadingButtons(source: string): string[] {
  return [...openingTags(source, "Button").filter((tag) => /\sloading=\{/.test(tag)), ...openingTags(source, "SubmitButton")];
}

describe("Ladetexte im Shop", () => {
  it("jeder Button mit Ladezustand uebergibt ein loadingLabel", () => {
    const missing: string[] = [];
    let checked = 0;
    for (const file of roots.flatMap(tsxFiles)) {
      const source = readFileSync(path.join(process.cwd(), file), "utf8");
      for (const tag of loadingButtons(source)) {
        checked += 1;
        if (!/\sloadingLabel=\{/.test(tag)) missing.push(`${file}: ${tag.replace(/\s+/g, " ").slice(0, 120)}`);
      }
    }
    expect(checked).toBeGreaterThan(20);
    expect(missing).toEqual([]);
  });

  it("Rabattcode-Formular nutzt common a11y.loading", () => {
    const source = readFileSync(path.join(process.cwd(), "src/components/shop/checkout/discount-form.tsx"), "utf8");
    expect(source).toMatch(/useTranslations\("common"\)/);
    expect(source.match(/loadingLabel=\{tc\("a11y\.loading"\)\}/g)?.length).toBe(2);
  });
});
