import "server-only";
import { exportFatturapaZipEntries, listInvoices } from "@/server/accounting";
import { buildZip, readZip, type ZipEntry } from "./zip";

export type FatturapaFile = { invoiceId: string; filename: string; xml: string };

/** Dateiname ohne Pfadanteile und nur mit Zeichen, die das SdI in Dateinamen zulaesst. */
export function archiveName(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? "";
  const clean = base.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "");
  return clean.length > 0 ? clean : "fattura.xml";
}

/**
 * Archiveintraege aus den XML-Dateien. Die Namen sind durch den fortlaufenden Progressivo eindeutig;
 * sollte dennoch ein Name doppelt vorkommen, erhaelt die spaetere Datei einen Zusatz, damit keine verloren geht.
 */
export function zipEntriesFor(files: FatturapaFile[]): { entries: ZipEntry[]; names: Map<string, string> } {
  const encoder = new TextEncoder();
  const used = new Set<string>();
  const names = new Map<string, string>();
  const entries = files.map((file) => {
    const wanted = archiveName(file.filename);
    let name = wanted;
    for (let n = 2; used.has(name.toLowerCase()); n++) {
      const dot = wanted.lastIndexOf(".");
      name = dot > 0 ? `${wanted.slice(0, dot)}-${n}${wanted.slice(dot)}` : `${wanted}-${n}`;
    }
    used.add(name.toLowerCase());
    names.set(file.invoiceId, name);
    return { name, data: encoder.encode(file.xml) };
  });
  return { entries, names };
}

const PAGE_SIZE = 200;
const MAX_PAGES = 500;

/** IDs aller Dokumente des Zeitraums, deren XML noch nicht exportiert wurde (SdI-Status "ausstehend"). */
async function pendingInvoiceIds(from: Date, to: Date): Promise<Set<string>> {
  const ids = new Set<string>();
  for (let page = 1; page <= MAX_PAGES; page++) {
    const result = await listInvoices({ sdiStatus: "pending", from, to }, { page, pageSize: PAGE_SIZE });
    for (const item of result.items) ids.add(item.id);
    if (result.items.length < PAGE_SIZE || ids.size >= result.total) break;
  }
  return ids;
}

/** Offene FatturaPA-Dateien des Zeitraums (nach Ausstellungsdatum, in Ausstellungsreihenfolge). */
export async function pendingFatturapaFiles(from: Date, to: Date): Promise<FatturapaFile[]> {
  const [pending, files] = await Promise.all([pendingInvoiceIds(from, to), exportFatturapaZipEntries(from, to)]);
  return files.filter((file) => pending.has(file.invoiceId));
}

/** Baut das Archiv und liest es zur Kontrolle sofort wieder ein (Anzahl und CRC jeder Datei). */
export function buildFatturapaZip(files: FatturapaFile[], now: Date = new Date()): { zip: Uint8Array; names: Map<string, string> } {
  const { entries, names } = zipEntriesFor(files);
  const zip = buildZip(entries, now);
  if (readZip(zip).length !== entries.length) throw new Error("ZIP-Selbstpruefung fehlgeschlagen: Anzahl der Dateien weicht ab.");
  return { zip, names };
}
