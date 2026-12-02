import { BrandLogo } from "./logo";
import { isBrandName } from "./geometry";

/**
 * Ladebildschirm beim ersten Aufruf einer Seite: OMLIVO-Schriftzug mit feiner goldener Linie auf Deep Black,
 * blendet nach kurzer Zeit aus (reines CSS, kein JavaScript, blockiert weder Inhalt noch Bedienung:
 * pointer-events: none; aria-hidden). Das Layout bleibt bei Seitenwechseln erhalten - der Ladebildschirm
 * erscheint also nur beim vollstaendigen Laden. Bei reduzierter Bewegung entfaellt er ganz.
 */
export function BrandSplash({ shopName }: { shopName: string }) {
  if (!isBrandName(shopName)) return null;
  return (
    <div
      aria-hidden="true"
      data-print-hidden
      className="brand-splash brand-stage"
    >
      <div className="flex flex-col items-center gap-6">
        <BrandLogo
          name={shopName}
          variant="full"
          size="lg"
          className="items-center"
        />
        <span className="brand-splash-line" />
      </div>
    </div>
  );
}
