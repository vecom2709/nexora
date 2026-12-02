import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Ein reines <form action={...}> mit useActionState setzt das Formular nach jeder Action zurueck, auch bei
// einem Fehler. Beide Formulare muessen deshalb ueber useFormAction (onSubmit + startTransition) absenden.
const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");

const forms = {
  Bewertung: { file: "src/components/shop/product/review-form.tsx", component: "ReviewForm" },
  Newsletter: { file: "src/app/[locale]/newsletter/_components/forms.tsx", component: "NewsletterForm" },
} as const;

/** Quelltext einer Komponente bis zur naechsten Funktion auf oberster Ebene. */
function componentSource(source: string, name: string): string {
  const start = source.indexOf(`export function ${name}(`);
  expect(start).toBeGreaterThanOrEqual(0);
  const ends = [source.indexOf("\nexport function ", start + 1), source.indexOf("\nfunction ", start + 1)].filter((i) => i > 0);
  return source.slice(start, ends.length ? Math.min(...ends) : undefined);
}

describe("Formulare behalten die Eingaben bei einem Fehler", () => {
  for (const [label, { file, component }] of Object.entries(forms)) {
    it(`${label}: sendet ueber useFormAction statt ueber ein reines form action`, () => {
      const body = componentSource(read(file), component);
      expect(body).toMatch(/useFormAction\(/);
      expect(body).toMatch(/<form \{\.\.\.formProps\}/);
      expect(body).not.toMatch(/<form[^>]*\saction=\{/);
      expect(body).not.toMatch(/useActionState/);
    });
  }

  it("Newsletter: der Absende-Button zeigt den Ladezustand aus useFormAction (useFormStatus greift bei onSubmit nicht)", () => {
    const body = componentSource(read(forms.Newsletter.file), forms.Newsletter.component);
    expect(body).toMatch(/<SubmitButton[^>]*\spending=\{pending\}/);
  });
});
