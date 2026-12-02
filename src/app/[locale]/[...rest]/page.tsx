import { notFound } from "next/navigation";

/**
 * Faengt alle unbekannten Pfade unterhalb einer Sprache ab, damit die 404-Seite des Shops
 * (mit Kopf- und Fusszeile, in der richtigen Sprache) statt der globalen erscheint.
 */
export default function CatchAllPage() {
  notFound();
}
