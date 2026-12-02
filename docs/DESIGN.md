# NEXORA-Designsystem „Premium European Retail“

Ein Designsystem für Shop, Kundenkonto, Verwaltung und E-Mails: ruhige, hochwertige Oberfläche, viel Weißraum,
warme Ivory-Töne, **ein** Akzent (Modern Green), Deep Emerald als Markenfarbe, Serifenschrift nur für Überschriften
im Shop. Keine UI-Bibliothek, keine externen Schriften (DSGVO), keine Tracking-Skripte, keine Gütesiegel, keine
erfundenen Kundenstimmen oder Bewertungen.

## Marke

### Grundfarben (fest)

| Name | Hex | Rolle |
|---|---|---|
| Deep Emerald | `#102B27` | Markenflächen, Logo-Zeichen, Bänder (`bg-brand`) |
| Modern Green | `#176B53` | Primäraktion, Links, Fokusring (heller Modus) |
| Warm Ivory | `#F6F5F0` | Seitenhintergrund (hell), Schrift auf Deep Emerald, Text (dunkel) |
| Pure White | `#FFFFFF` | Karten, Dialoge, Schrift auf Modern Green |
| Anthracite | `#202323` | Fließtext (hell) |

Quelle im Code: `BRAND_COLORS` in `src/components/brand/palette.ts`. Dort liegen auch `LOGO_COLORS`,
`EMAIL_COLORS`/`EMAIL_COLORS_DARK` und die reine Kontrastfunktion `contrast(fg, bg)` / `meetsAA(fg, bg, use)`.

Belegte Kontraste (WCAG 2.x, geprüft in `src/components/brand/palette.test.ts`):

| Kombination | Verhältnis | AA |
|---|---|---|
| Pure White auf Modern Green (Button) | 6,43 : 1 | ✓ Text |
| Warm Ivory auf Deep Emerald (Markenband) | 13,77 : 1 | ✓ Text |
| Anthracite auf Warm Ivory (Fließtext) | 14,51 : 1 | ✓ Text |
| Modern Green auf Warm Ivory (Link) | 5,89 : 1 | ✓ Text |
| Dunkel: Akzent `#5CCAA3` auf Grund `#0C1513` | 9,21 : 1 | ✓ Text |

### Logo

- `src/components/brand/logo.tsx`: `NexoraMark` (Zeichen), `NexoraWordmark` (Wortmarke), `BrandLogo` (beides).
- **Zeichen:** abgerundetes Quadrat in Deep Emerald, darin ein monolinearer Linienzug in Form eines „N“, der in
  einem hellgrünen Knotenpunkt endet. **Wortmarke:** geometrische Monoline-Versalien „NEXORA“ mit weiter Laufweite.
  Eigenständig entworfen, keine Anlehnung an fremde Marken.
- Geometrie an genau einer Stelle: `src/components/brand/geometry.ts`. Daraus entstehen Komponente,
  `src/app/icon.svg`, `public/favicon.svg` (beide mit Dunkelmodus per `prefers-color-scheme`) und
  `src/app/apple-icon.png` (180 × 180, ohne Zusatzpakete gerastert in `raster.ts`).
  Nach einer Änderung: `npx tsx src/components/brand/raster.ts` – `brand.test.ts` prüft, dass die eingecheckten
  Dateien Byte für Byte bzw. Pixel für Pixel der Geometrie entsprechen.
- Farben über Tokens `--logo-mark`, `--logo-mark-fg`, `--logo-accent` (im Dunkelmodus Modern Green mit weißem Strich);
  die Wortmarke nimmt `currentColor`.
- `BrandLogo name={shopName}` zeigt die Wortmarke nur, wenn der Shopname „NEXORA …“ ist (`isNexoraName`), sonst den
  Namen als Text neben dem Zeichen. Der Name steht immer als echter Text (sr-only) im Logo – Links haben so einen Namen.
- Markenzusatz `BRAND_TAGLINE` = „Smart Shopping“ (Teil der Marke, nicht übersetzt).
- Schutzraum: mindestens die halbe Zeichenbreite frei um das Logo; Zeichen nicht unter 20 px.

## Farben

Alle Farben sind CSS-Variablen in `src/app/globals.css` und als Tailwind-Utilities verfügbar. **Keine festen
Farbwerte und keine Tailwind-Standardfarben (`gray-500` …) in Komponenten** – nur diese Tokens, sonst bricht der Dunkelmodus.

| Utility | Hell | Dunkel | Verwendung |
|---|---|---|---|
| `bg-background` | `#F6F5F0` Ivory | `#0C1513` | Seitenhintergrund |
| `bg-surface` | `#FFFFFF` | `#121E1B` | Karten, Dialoge, Formularfelder |
| `bg-muted` | `#ECEAE2` | `#192825` | zurückhaltende Flächen, Hover |
| `border-border` / `border-border-strong` | `#E0DDD3` / `#858A84` | `#263834` / `#667A74` | Trennlinien / Rahmen von Bedienelementen (≥ 3:1) |
| `text-foreground` / `text-muted-foreground` / `text-subtle` | `#202323` / `#4C5250` / `#5D6461` | `#F6F5F0` / `#BCC5C1` / `#9EA9A4` | Text, Sekundärtext, Hilfstext (alle ≥ 4.5:1) |
| `bg-accent` + `text-accent-foreground`, `hover:bg-accent-hover` | `#176B53` / weiß | `#5CCAA3` / `#0C1513` | Primäraktion |
| `text-accent`, `bg-accent-soft` | | | Links, aktive Zustände |
| `bg-brand` + `text-brand-foreground`, `text-brand-muted` | `#102B27` / Ivory | `#143A33` / Ivory | Markenbänder, Hero-Flächen |
| `success` / `warning` / `danger` / `info` jeweils mit `-soft` | | | Statusfarben (Text auf weicher Fläche) |

Der dunkle Modus ist aus Deep Emerald abgeleitet (emerald-getönte Grautöne statt neutralem Schwarz), Text in Warm Ivory.

Hell/Dunkel: Standard folgt `prefers-color-scheme`; der Umschalter (`ThemeToggle`) setzt das Cookie `theme`
(`light`/`dark`, fehlt = System). Die Layouts lesen es auf dem Server und setzen `<html data-theme>` – ohne
Inline-Skript und ohne Flackern. Die Variante `dark:` steht zur Verfügung, wird wegen der Tokens aber selten gebraucht.

`src/lib/ui/tokens.test.ts` und `src/components/brand/palette.test.ts` prüfen die WCAG-AA-Kontraste beider Modi
direkt aus der CSS-Datei und dass die Tokens aus den Grundfarben abgeleitet sind. Wer eine Farbe ändert, muss beide
Dunkel-Blöcke (System und Umschalter) gleich halten – der Test meldet Abweichungen.

## Typografie, Abstände, Form

- `font-sans` (Systemschrift) für alles, `font-display` (System-Serife) mit `tracking-display` für Shop-Überschriften,
  `tracking-eyebrow` + `uppercase` für kleine Vorzeilen.
- Seitenrand `px-gutter`, Abschnittsabstand `py-section`, Breiten `max-w-page` (80rem) und `max-w-prose-wide`.
- Radien `rounded-xs … rounded-2xl`, Schatten `shadow-xs … shadow-xl` (im Dunkelmodus automatisch kräftiger).
- Bewegung: `animate-fade-in`, `animate-slide-up`, `animate-scale-in`, `animate-slide-in-left/right`, `animate-shimmer`,
  Kurven `ease-out-soft`, `ease-in-out-soft`. `transition-*` ohne Dauer nutzt 180 ms mit `ease-out-soft`
  (`--default-transition-*`). `prefers-reduced-motion` schaltet alle Animationen und Übergänge global ab;
  Bewegungen wie Anheben/Zoomen zusätzlich mit `motion-reduce:` neutralisieren.
- Abschnittsabstand `py-section` ist großzügig (3,5–7 rem); Produktraster mit `gap-y-10`/`gap-y-12`.
- Fokus: global sichtbarer 2px-Ring über `:focus-visible` – nicht pro Komponente entfernen.
- Bedienelemente sind mindestens 40–44px hoch. `data-print-hidden` blendet Elemente im Druck aus.

## Bausteine (`@/components/ui`)

`Button` (`variant`, `size`, `loading`, `asChild`), `buttonVariants`, `Input`, `Textarea`, `Select`, `Checkbox`,
`RadioGroup`, `Label`, `Field`, `Badge`, `StatusBadge`, `Card*`, `Table*`, `Tabs*`, `Dialog`, `Drawer`, `Dropdown`,
`ToastProvider`/`useToast`, `Skeleton`, `Spinner`, `Pagination`, `Breadcrumbs`, `EmptyState`, `Alert`, `FormMessage`,
`ActionMessage`, `Price`, `QuantityStepper`, `Container`, `SectionHeading`, `Separator`, `SubmitButton`,
`ConfirmButton`, `DataList`, `Stat`, `LineChart`, `BarChart`, `useErrorMessage`, `ProductTile*`.

### Produktkarten-Basis (`ProductTile*`, `src/components/ui/product-tile.tsx`)

Bausteine für jede Produktkachel (Raster, Wunschliste, Vergleich, Empfehlungen): `ProductTile` (`framed`, `muted`),
`ProductTileMedia` (`ratio`, `emptyLabel` – ohne Bild ruhiger Platzhalter, nie ein erfundenes Bild),
`ProductTileBadges`, `ProductTileActions`, `ProductTileBody`, `ProductTileEyebrow`, `ProductTileTitle`,
`ProductTileMeta`, `ProductTileSkeleton`, `ProductTileGrid`, dazu `productTileImageClasses` (für `next/image fill`)
und `productTileLinkClasses` (Link im Titel macht die ganze Karte klickbar). Keine Texte eingebaut – Beschriftungen
übergibt der Aufrufer in der jeweiligen Sprache. Plaketten nur für echte Zustände (Angebot, nicht lieferbar),
keine Werbesiegel; Bewertungen nur aus verifizierten Bestellungen (Bereich Reviews).

Regeln:

- **Formulare:** jedes Feld in `<Field label error hint>` – das verknüpft Label, Hinweis und Fehler per ARIA.
- **Texte in Komponenten:** eingebaute Beschriftungen (Schließen, Seite …) sind deutsch voreingestellt (Verwaltung).
  Im Shop die Übersetzung über die jeweilige `labels`-/`closeLabel`-Prop aus dem Namensraum `common` übergeben.
- **Links:** Shop → `Link` aus `@/i18n/navigation` (Pfad ohne Sprache, Ziele aus `SHOP_ROUTES`); Verwaltung → `next/link`.
  `Breadcrumbs`, `Pagination`, `Dropdown` nehmen dafür `linkComponent`.
- **Funktions-Props** (`Pagination.hrefFor`, `Chart.formatValue`) nicht von Server- an Client-Komponenten reichen.
- **Geld:** immer `Price` bzw. `formatMoney` mit Integer-Cent.
- **Status:** `<StatusBadge kind="order" status={…} />`; im Shop zusätzlich `label={t(shopOrderStatusKey(status))}`.
- **Gefährliche Aktionen** (löschen, stornieren, erstatten): `ConfirmButton`.

## Server Actions

```ts
"use server";
export async function saveThing(_: ActionResult<Thing> | null, formData: FormData) {
  return runAction(async () => { /* zod-Validierung, Modulaufruf */ });
}
```

`runAction` (`@/lib/ui/action`) liefert `ActionResult`: `DomainError` → `code`, `ZodError` → `code: "validation"` mit
`fieldErrors` (Schlüssel = Feldpfad, formularweite Fehler unter `_form`), alles andere → `"internal"` (geloggt).
Anzeige: `<ActionMessage result={state} />`, Feldfehler: `<Field error={fieldError(state, "email")}>`.
Shop: `translate={useErrorMessage()}`; Verwaltung: Standard (deutsch), optional `runAction(fn, { exposeMessage: true })`.

## Sprachen

- Routing: `/it` (Standard), `/de`, `/en`, `/fr`, `/es` – Präfix immer; `/admin` und `/api` ohne Sprache.
- Texte: `messages/<locale>/<namespace>.json`, Namensräume in `src/i18n/namespaces.ts`. Zugriff:
  `useTranslations("cart")` bzw. `getTranslations({ locale, namespace: "cart" })`.
- Fehlende Schlüssel fallen auf Italienisch zurück. `src/i18n/messages.test.ts` prüft für `common`, `nav`, `footer`,
  `errors` gleiche Schlüssel und Platzhalter in allen Sprachen – neue Namensräume dort unter `COMPLETE` eintragen.
- Fehlercodes: `messages/*/errors.json` unter `codes` **und** `KNOWN_ERROR_CODES` in `src/lib/ui/errors.ts`.
- hreflang: Das Sprach-Layout setzt `alternates` für jede Seite automatisch. Seiten mit eigener kanonischer Adresse
  überschreiben mit `localeAlternates(pfad, locale)` aus `@/i18n/alternates`.

## Layouts

- `src/app/[locale]/layout.tsx`: `<html lang>`, Kopfzeile, `<main id="main">`, Fußzeile, Cookie-Hinweis, Toasts.
  Seiten rendern **kein** eigenes `<main>` und beginnen mit `<Container>`. Kopfzeile und Fußzeile zeigen `BrandLogo`.
- `src/app/admin/(panel)/layout.tsx`: Zugriffsschutz (`requireBackoffice`, sonst Umleitung auf `/admin/login`) und
  `AdminShell`. Seiten beginnen mit `<AdminPageHeader title … />` aus `@/components/admin/shell/page-header`.
- `src/app/admin/(auth)/layout.tsx`: zentrierte Spalte für Anmeldung und Zwei-Faktor-Abfrage, ohne Schutz.

### Verwaltungs-Shell (`src/components/admin/shell`)

- `AdminShell` (Server Component, async) liest die Verwaltungssprache (`getAdminLocale`) und die Texte aus dem
  Admin-Namensraum **`nav`** (`messages/admin/{de,it}/nav.json`: `groups.*`, `items.*`, `shell.*`); Rollennamen aus
  `common.roles.*`. Seitenleiste mit `BrandLogo` (Unterzeile „Verwaltung“/„Amministrazione“), Kopfzeile mit
  Sprachumschalter DE/IT (`AdminLocaleSwitcher` → Server Action `setAdminLocaleAction`, funktioniert auch ohne
  JavaScript), Hell/Dunkel-Umschalter, Benutzer, Rolle, Abmelden. Übersetzte Teile tragen `lang` der Verwaltungssprache.
- Navigation: `ADMIN_NAV_SECTIONS` in `nav-items.ts`. Jeder Punkt nennt die Berechtigung seiner Seite;
  `adminNavForRole(role)` zeigt nur Erlaubtes (`can()` aus `@/lib/permissions`), leere Gruppen entfallen, Kunden und
  unbekannte Rollen sehen nichts. Die verbindliche Prüfung bleibt in jeder Seite (`requirePermission…`).
- Gruppen und Punkte: Überblick (Dashboard, Statistiken) · Verkauf und Service (Bestellungen, Kunden, Retouren,
  Kundenservice) · Sortiment (Produkte, Produktfinder, Preisregeln, Kategorien) · Einkauf und Versand (Lieferanten,
  Einkauf, Versand) · Geld und Steuern (Zahlungen/Stripe, Bank, Finanzen, Rechnungen, Ausgaben, Auswertungen, Steuern)
  · Marketing (Marketing, Rabattcodes) · Steuerung (Control Center, Automatisierung) · System (Benutzer,
  Einstellungen, Sicherheit, Backups, Fehlerprotokolle, Audit-Log, Einrichtung).
- Neue Bereiche: Punkt in `ADMIN_NAV_SECTIONS` mit Berechtigung eintragen, Text unter `items.<key>` in beiden
  Sprachdateien, Icon in `admin-nav.tsx`. Pfade, die noch nicht in `ADMIN_ROUTES` stehen, liegen in `NEXORA_ADMIN_PATHS`.

## E-Mails (`src/server/email/layout.ts`)

- Tabellenbasiert, alle Farben inline (`EMAIL_COLORS`): Warm-Ivory-Seite, weiße Karte mit 14 px Radius, Anthrazit-Text,
  Buttons in Modern Green, Markenkopf mit Deep-Emerald-Feld (Initiale) und Schriftzug „NEXORA“ in weiter Laufweite.
- Dunkelmodus: `color-scheme: light dark` plus `<style>` mit `@media (prefers-color-scheme: dark)` und
  `[data-ogsc]`-Regeln (Outlook) auf Klassen `nx-*`; Programme ohne `<style>` zeigen den hellen Entwurf.
- Keine Bilder, keine externen Schriften, keine Tracking-Pixel; alle Inhalte werden escaped. Die Textfassung bleibt schlicht.

## Sicherheit im Frontend

- Sicherheitsheader für alle Routen in `next.config.ts`; die Content-Security-Policy mit Nonce je Anfrage setzt
  `src/proxy.ts`. Inline-Skripte brauchen die Nonce (`headers().get("x-nonce")`); besser ganz vermeiden.
- Inline-Styles (`style={…}`) sind erlaubt, externe Skripte, Schriften, iframes und fremde `fetch`-Ziele nicht.
- `/admin`: `X-Robots-Tag: noindex`, `Cache-Control: no-store`.
