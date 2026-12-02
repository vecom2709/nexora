import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Button/SubmitButton haben keinen Standard-Screenreader-Text (Spinner sonst nur dekorativ). Im Shop (fuenf Sprachen)
// soll jede Schaltflaeche mit Ladezustand ein uebersetztes loadingLabel mitgeben.
const files = ["src/components/shop/assistant/chat-widget.tsx", "src/app/[locale]/newsletter/_components/forms.tsx"];

/** Oeffnende JSX-Tags genau dieses Namens (bis zum ersten ">" ausserhalb von {...}). */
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

describe("Shop-Schaltflaechen mit Ladezustand", () => {
  for (const file of files) {
    it(`${file}: jede Schaltflaeche mit Ladezustand hat ein uebersetztes loadingLabel`, () => {
      const source = readFileSync(path.join(process.cwd(), file), "utf8");
      const buttons = openingTags(source, "Button").filter((tag) => /\sloading=\{/.test(tag));
      const submits = openingTags(source, "SubmitButton");
      expect(buttons.length + submits.length).toBeGreaterThan(0);
      for (const tag of [...buttons, ...submits]) {
        expect(tag, tag).toMatch(/\sloadingLabel=\{tc\("a11y\.loading"\)\}/);
      }
    });
  }
});
