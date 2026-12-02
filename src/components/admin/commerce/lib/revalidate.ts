import "server-only";
import { revalidatePath } from "next/cache";

/**
 * Nach Aenderungen an Sortiment, Versand oder Rabatten: Verwaltungsseiten und alle Shop-Seiten neu
 * aufbauen lassen (Produkte und Kategorien erscheinen in Kopfzeile, Listen und Detailseiten).
 */
export function revalidateAdminAndShop(...adminPaths: string[]): void {
  for (const path of adminPaths) revalidatePath(path);
  revalidatePath("/[locale]", "layout");
}

/** Nur Verwaltungsseiten (z. B. Bestellungen - der Shop zeigt sie ohnehin ohne Zwischenspeicher). */
export function revalidateAdmin(...adminPaths: string[]): void {
  for (const path of adminPaths) revalidatePath(path);
}
