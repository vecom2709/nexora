import { z } from "zod";

/** Wert der Paketdienst-Auswahl fuer "nicht in der Liste" (dann zaehlt das Freitextfeld). */
export const OTHER_CARRIER = "other";

const shipmentSchema = z
  .object({
    carrier: z.string().trim().max(100).default(""),
    carrierOther: z.string().trim().max(100, "Höchstens 100 Zeichen.").default(""),
    trackingNumber: z.string().trim().max(100, "Höchstens 100 Zeichen.").default(""),
    trackingUrl: z.string().trim().max(2000, "Höchstens 2000 Zeichen.").default(""),
    shippedAt: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Bitte ein gültiges Datum angeben.")]).default(""),
  })
  .superRefine((value, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if (value.carrier === OTHER_CARRIER && value.carrierOther === "") issue("carrierOther", "Bitte den Paketdienst angeben.");
    if (value.trackingNumber === "" && value.trackingUrl === "") issue("trackingNumber", "Bitte eine Sendungsnummer oder eine Tracking-URL angeben.");
    if (value.trackingUrl !== "") {
      let valid = false;
      try {
        const url = new URL(value.trackingUrl);
        valid = url.protocol === "http:" || url.protocol === "https:";
      } catch {
        valid = false;
      }
      if (!valid) issue("trackingUrl", "Vollständige Adresse mit http:// oder https:// angeben.");
    }
    if (value.shippedAt !== "") {
      const date = new Date(`${value.shippedAt}T12:00:00.000Z`);
      if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value.shippedAt) issue("shippedAt", "Bitte ein gültiges Datum angeben.");
      else if (date.getTime() > Date.now() + 36 * 60 * 60 * 1000) issue("shippedAt", "Das Versanddatum darf nicht in der Zukunft liegen.");
    }
  });

export type ShipmentFormInput = {
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  /** Mittag UTC des gewaehlten Tages - faellt in jeder europaeischen Zeitzone auf dasselbe Kalenderdatum. */
  shippedAt?: Date;
};

/** Formulardaten der Sendungserfassung -> Eingabe fuer suppliers.recordShipment. Wirft ZodError mit Feldnamen als Pfad. */
export function parseShipmentForm(formData: FormData): ShipmentFormInput {
  const raw: Record<string, unknown> = {};
  for (const key of ["carrier", "carrierOther", "trackingNumber", "trackingUrl", "shippedAt"]) {
    const value = formData.get(key);
    if (typeof value === "string") raw[key] = value;
  }
  const data = shipmentSchema.parse(raw);
  const carrier = data.carrier === OTHER_CARRIER ? data.carrierOther : data.carrier;
  const input: ShipmentFormInput = {
    carrier: carrier || null,
    trackingNumber: data.trackingNumber || null,
    trackingUrl: data.trackingUrl || null,
  };
  if (data.shippedAt !== "") input.shippedAt = new Date(`${data.shippedAt}T12:00:00.000Z`);
  return input;
}
