/** Ergebnis von "Feed testen" fuer die Zuordnungsmaske (gekuerzt und serialisierbar). */
export type FeedPreviewItem = {
  supplierSku: string;
  name: string | null;
  description: string | null;
  costCents: number | null;
  stock: number | null;
  ean: string | null;
  imageUrl: string | null;
  weightGrams: number | null;
  brand: string | null;
  category: string | null;
};

export type FeedPreview = {
  format: "csv" | "xml";
  /** Erkannte Spalten (CSV-Kopf bzw. XML-Pfade). */
  columns: string[];
  /** XML: verwendeter bzw. automatisch erkannter Artikel-Pfad. */
  itemPath: string | null;
  totalRows: number;
  rows: { line: number; raw: Record<string, string>; item: FeedPreviewItem | null; error: string | null }[];
  /** true: Vorschau mit der gespeicherten Konfiguration (der Feed braucht die hinterlegten Zugangsdaten). */
  usedSavedConfig: boolean;
};
