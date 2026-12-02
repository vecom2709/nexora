"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, ImageOff } from "lucide-react";
import { opsErrorMessage } from "@/components/admin/ops/error-text";
import { formatBytes } from "@/components/admin/ops/format";
import { financeErrorMessage } from "@/components/admin/finance/errors";
import { useFormAction, type FormAction } from "@/components/admin/finance/use-form-action";
import { ActionMessage, Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { ConfirmButton, SubmitButton } from "@/components/ui/form-buttons";
import { Input, Textarea, controlClasses } from "@/components/ui/input";
import { MEDIA_UPLOAD_MAX_BYTES } from "@/lib/media";
import type { ActionResult } from "@/lib/ui/action";
import { cn } from "@/lib/ui/cn";

export type MediaEntry = { name: string; url: string; bytes: number; width: number | null; height: number | null; createdAt: string };

const UPLOAD_URL = "/admin/settings/storefront/upload";

const fileInputClasses = cn(
  controlClasses,
  "h-11 cursor-pointer px-0 py-0 file:mr-3 file:h-full file:cursor-pointer file:border-0 file:border-r file:border-border file:bg-muted file:px-3.5 file:text-sm file:font-medium file:text-foreground",
);

/* ------------------------------------------------------------------ */
/* Upload                                                              */
/* ------------------------------------------------------------------ */

export function MediaUploadForm() {
  const router = useRouter();
  const [result, setResult] = useState<ActionResult<{ url: string }> | null>(null);
  const [pending, setPending] = useState(false);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const files = Array.from((form.elements.namedItem("file") as HTMLInputElement | null)?.files ?? []);
    if (files.length === 0) {
      setResult({ ok: false, code: "file_missing" });
      return;
    }
    const tooLarge = files.find((file) => file.size > MEDIA_UPLOAD_MAX_BYTES);
    if (tooLarge) {
      setResult({ ok: false, code: "file_too_large", message: `„${tooLarge.name}“ ist zu groß (höchstens ${formatBytes(MEDIA_UPLOAD_MAX_BYTES)}).` });
      return;
    }
    setPending(true);
    setResult(null);
    let last: ActionResult<{ url: string }> | null = null;
    try {
      // Nacheinander hochladen: jedes Bild wird auf dem Server umgerechnet, das haelt die Last klein.
      for (const file of files) {
        const data = new FormData();
        data.set("file", file);
        const response = await fetch(UPLOAD_URL, { method: "POST", body: data, credentials: "same-origin", headers: { Accept: "application/json" } });
        let body: unknown = null;
        try {
          body = await response.json();
        } catch {
          body = null;
        }
        if (typeof body === "object" && body !== null && "ok" in body) {
          last = body as ActionResult<{ url: string }>;
        } else {
          last = { ok: false, code: response.status === 413 ? "file_too_large" : response.status === 401 ? "unauthenticated" : "internal" };
        }
        if (!last.ok) break;
      }
    } catch {
      last = { ok: false, code: "network" };
    } finally {
      setPending(false);
    }
    setResult(last);
    if (last?.ok) {
      form.reset();
      router.refresh();
    }
  };

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <Field
        label="Bilder hochladen"
        hint={`JPG, PNG, WebP, AVIF oder HEIC, je höchstens ${formatBytes(MEDIA_UPLOAD_MAX_BYTES)}. Die Bilder werden automatisch in WebP umgerechnet, auf höchstens 2560 Pixel verkleinert und von Metadaten (z. B. GPS-Position) befreit. Für den Hintergrund der Startseite eignen sich dunkle Querformate ab 1920 Pixel Breite.`}
      >
        <input name="file" type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif" multiple className={fileInputClasses} />
      </Field>
      <ActionMessage result={result} translate={opsErrorMessage} success="Die Bilder wurden hochgeladen." />
      <div>
        <SubmitButton pending={pending}>Hochladen</SubmitButton>
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Bibliothek                                                          */
/* ------------------------------------------------------------------ */

function CopyUrlButton({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          setCopied(false);
        }
      }}
    >
      {copied ? <Check aria-hidden="true" className="size-4" /> : <Copy aria-hidden="true" className="size-4" />}
      {copied ? "Kopiert" : "Adresse kopieren"}
    </Button>
  );
}

function DeleteMediaForm({ name, action }: { name: string; action: FormAction }) {
  const router = useRouter();
  const { result, pending, onSubmit } = useFormAction(action, { onSuccess: () => router.refresh() });
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2">
      <input type="hidden" name="name" value={name} />
      <ConfirmButton
        size="sm"
        loading={pending}
        title="Bild löschen?"
        description="Das Bild wird endgültig vom Server entfernt. Bilder, die auf der Startseite oder bei einer Kategorie verwendet werden, lassen sich nicht löschen."
        confirmLabel="Löschen"
      >
        Löschen
      </ConfirmButton>
      {result && !result.ok ? <ActionMessage result={result} translate={financeErrorMessage} /> : null}
    </form>
  );
}

export function MediaLibrary({ items, deleteAction, inUse }: { items: MediaEntry[]; deleteAction: FormAction; inUse: Record<string, string> }) {
  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
        <ImageOff aria-hidden="true" className="size-6" />
        Noch keine Bilder hochgeladen.
      </div>
    );
  }
  return (
    <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {items.map((item) => (
        <li key={item.name} className="flex flex-col overflow-hidden rounded-lg border border-border bg-background">
          {/* eslint-disable-next-line @next/next/no-img-element -- Vorschau der eigenen Datei, bereits als WebP verkleinert */}
          <img src={item.url} alt="" loading="lazy" className="aspect-video w-full bg-muted object-cover" />
          <div className="flex flex-1 flex-col gap-3 p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
              <span>
                {item.width && item.height ? `${item.width} × ${item.height} px · ` : ""}
                {formatBytes(item.bytes)}
              </span>
              {inUse[item.name] ? <span className="rounded bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent">{inUse[item.name]}</span> : null}
            </div>
            <code className="truncate rounded bg-muted px-2 py-1 text-xs" title={item.url}>
              {item.url}
            </code>
            <div className="mt-auto flex flex-wrap items-start gap-2">
              <CopyUrlButton url={item.url} />
              <DeleteMediaForm name={item.name} action={deleteAction} />
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------ */
/* Startseite                                                          */
/* ------------------------------------------------------------------ */

function ImagePicker({ name, items, value, label, hint }: { name: string; items: MediaEntry[]; value: string; label: string; hint: string }) {
  const [selected, setSelected] = useState(value);
  const options = [{ name: "", url: "" }, ...items.map((item) => ({ name: item.name, url: item.url }))];
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium text-foreground">{label}</legend>
      <p className="text-sm text-muted-foreground">{hint}</p>
      <div className="mt-1 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {options.map((option) => (
          <label
            key={option.name || "none"}
            className={cn(
              "relative flex aspect-video cursor-pointer items-center justify-center overflow-hidden rounded-lg border-2 bg-muted text-sm text-muted-foreground transition-colors focus-within:ring-2 focus-within:ring-ring",
              selected === option.name ? "border-accent" : "border-transparent hover:border-border",
            )}
          >
            <input type="radio" name={name} value={option.name} checked={selected === option.name} onChange={() => setSelected(option.name)} className="sr-only" />
            {option.url ? (
              // eslint-disable-next-line @next/next/no-img-element -- Vorschau aus der eigenen Medienbibliothek
              <img src={option.url} alt="" loading="lazy" className="size-full object-cover" />
            ) : (
              <span>Kein Bild</span>
            )}
            {selected === option.name ? (
              <span className="absolute top-1.5 right-1.5 flex size-6 items-center justify-center rounded-full bg-accent text-accent-foreground">
                <Check aria-hidden="true" className="size-4" />
                <span className="sr-only">ausgewählt</span>
              </span>
            ) : null}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const INTENSITY_OPTIONS = [
  { value: "subtle", label: "Dezent", hint: "Bild nur angedeutet, Logo steht klar im Vordergrund" },
  { value: "medium", label: "Mittel", hint: "Ausgewogen (empfohlen)" },
  { value: "strong", label: "Kräftig", hint: "Bild deutlich sichtbar - nur bei sehr dunklen Bildern" },
] as const;

export type StorefrontValues = {
  hero: { image: string; intensity: "subtle" | "medium" | "strong" };
  brand: { image: string; eyebrow: Record<string, string>; title: Record<string, string>; text: Record<string, string> };
};

export function StorefrontForm({
  action,
  values,
  items,
  locales,
  defaultLocale,
}: {
  action: FormAction;
  values: StorefrontValues;
  items: MediaEntry[];
  locales: { code: string; label: string }[];
  defaultLocale: string;
}) {
  const router = useRouter();
  const { result, pending, onSubmit } = useFormAction(action, { onSuccess: () => router.refresh() });
  const [intensity, setIntensity] = useState(values.hero.intensity);

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-10">
      {items.length === 0 ? (
        <Alert tone="info" title="Zuerst Bilder hochladen">
          Laden Sie oben in der Medienbibliothek Bilder hoch – danach können Sie sie hier auswählen.
        </Alert>
      ) : null}

      <section className="flex flex-col gap-5">
        <h3 className="text-base font-semibold text-foreground">Hintergrundbild hinter dem Logo</h3>
        <ImagePicker
          name="hero.image"
          items={items}
          value={values.hero.image}
          label="Bild"
          hint="Ein großes Stimmungsbild hinter Logo und Slogan. Es wird abgedunkelt und mit dem goldenen Lichtkegel überlagert, damit das Logo lesbar bleibt."
        />
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium text-foreground">Sichtbarkeit des Bildes</legend>
          <div className="flex flex-wrap gap-3">
            {INTENSITY_OPTIONS.map((option) => (
              <label
                key={option.value}
                className={cn(
                  "flex max-w-56 cursor-pointer flex-col gap-0.5 rounded-lg border px-3 py-2 text-sm focus-within:ring-2 focus-within:ring-ring",
                  intensity === option.value ? "border-accent bg-accent/10" : "border-border",
                )}
              >
                <input
                  type="radio"
                  name="hero.intensity"
                  value={option.value}
                  checked={intensity === option.value}
                  onChange={() => setIntensity(option.value)}
                  className="sr-only"
                />
                <span className="font-medium text-foreground">{option.label}</span>
                <span className="text-muted-foreground">{option.hint}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </section>

      <section className="flex flex-col gap-5 border-t border-border pt-8">
        <div>
          <h3 className="text-base font-semibold text-foreground">Markenabschnitt</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Großes Bild mit kurzem Text zwischen den Produkten. Der Abschnitt erscheint nur, wenn ein Bild gewählt und für die Standardsprache eine
            Überschrift eingetragen ist. Fehlt eine andere Sprache, wird dort der Text der Standardsprache gezeigt.
          </p>
        </div>
        <ImagePicker name="brand.image" items={items} value={values.brand.image} label="Bild" hint="Hochformat oder Querformat, z. B. ein Produkt in Szene gesetzt." />
        <div className="flex flex-col gap-3">
          {locales.map((locale) => (
            <details key={locale.code} open={locale.code === defaultLocale} className="rounded-lg border border-border p-4 open:pb-5">
              <summary className="cursor-pointer text-sm font-medium text-foreground">
                {locale.label}
                {locale.code === defaultLocale ? " (Standardsprache)" : ""}
                {values.brand.title[locale.code] ? "" : " – noch leer"}
              </summary>
              <div className="mt-4 flex flex-col gap-4">
                <Field label="Kleine Zeile über der Überschrift" optionalLabel="optional" hint="z. B. „Die OMLIVO-Auswahl“ – höchstens 60 Zeichen.">
                  <Input name={`brand.eyebrow.${locale.code}`} defaultValue={values.brand.eyebrow[locale.code] ?? ""} maxLength={60} autoComplete="off" />
                </Field>
                <Field label="Überschrift" optionalLabel={locale.code === defaultLocale ? undefined : "optional"} hint="Höchstens 120 Zeichen.">
                  <Input name={`brand.title.${locale.code}`} defaultValue={values.brand.title[locale.code] ?? ""} maxLength={120} autoComplete="off" />
                </Field>
                <Field label="Text" optionalLabel="optional" hint="Zwei bis drei Sätze, höchstens 600 Zeichen. Bitte nur zutreffende Aussagen (keine erfundenen Auszeichnungen oder Kundenzahlen).">
                  <Textarea name={`brand.text.${locale.code}`} defaultValue={values.brand.text[locale.code] ?? ""} maxLength={600} rows={4} />
                </Field>
              </div>
            </details>
          ))}
        </div>
      </section>

      <div className="flex flex-col gap-3 border-t border-border pt-5">
        <ActionMessage result={result} translate={financeErrorMessage} success="Die Startseite wurde gespeichert." />
        <div>
          <SubmitButton pending={pending}>Speichern</SubmitButton>
        </div>
      </div>
    </form>
  );
}
