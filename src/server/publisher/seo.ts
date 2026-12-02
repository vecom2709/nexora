/**
 * Regelbasierter SEO-Titel-Vorschlag (keine KI, keine erfundenen Eigenschaften): Marke + Produktname +
 * Hauptmerkmal aus den Variantenoptionen. Der Vorschlag ist nur ein Startwert und wird in der Verwaltung bearbeitet.
 */
export const SEO_TITLE_MAX = 60;

function clean(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

export function suggestSeoTitle(input: { brand: string | null; name: string; feature?: string | null }): string {
  const brand = clean(input.brand);
  const name = clean(input.name);
  const feature = clean(input.feature);
  const parts: string[] = [];
  // Marke nicht doppeln, wenn der Name schon mit ihr beginnt.
  if (brand && !name.toLowerCase().startsWith(brand.toLowerCase())) parts.push(brand);
  if (name) parts.push(name);
  let title = parts.join(" ");
  if (feature && !title.toLowerCase().includes(feature.toLowerCase())) {
    const withFeature = `${title} – ${feature}`;
    if (withFeature.length <= SEO_TITLE_MAX) title = withFeature;
  }
  if (title.length <= SEO_TITLE_MAX) return title;
  // Am Wortende kuerzen statt mitten im Wort.
  const cut = title.slice(0, SEO_TITLE_MAX + 1);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 20 ? cut.slice(0, lastSpace) : title.slice(0, SEO_TITLE_MAX)).replace(/[\s–,-]+$/, "");
}

/** Hauptmerkmal: Werte der ersten Variantenoption, wenn alle Varianten dieselbe Option haben (z. B. "Farbe"). */
export function mainFeature(variants: readonly { options: Record<string, string> }[]): string | null {
  const first = variants[0];
  if (!first) return null;
  const keys = Object.keys(first.options);
  const key = keys[0];
  if (!key) return null;
  const values = [...new Set(variants.map((v) => clean(v.options[key])).filter((v) => v !== ""))];
  if (values.length === 0) return null;
  if (values.length === 1) return values[0] ?? null;
  return values.length <= 3 ? values.join(", ") : null;
}
