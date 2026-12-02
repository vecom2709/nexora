import Image from "next/image";
import { ImageOff } from "lucide-react";
import { cn } from "@/lib/ui/cn";
import { safeImageSrc } from "./totals";

type ProductThumbProps = {
  src: string | null;
  /** Kantenlaenge in CSS-Pixeln (fuer `sizes`). */
  size?: 64 | 96;
  className?: string;
};

/**
 * Quadratisches Produktbild fuer Warenkorb, Kasse und Bestellung. Rein dekorativ (der Produktname steht
 * daneben), daher mit leerem alt. Ohne ladbares Bild erscheint ein neutrales Symbol.
 */
export function ProductThumb({ src, size = 96, className }: ProductThumbProps) {
  const safe = safeImageSrc(src);
  return (
    <div
      className={cn(
        "relative shrink-0 overflow-hidden rounded-lg border border-border bg-muted",
        size === 96 ? "size-20 sm:size-24" : "size-16",
        className,
      )}
    >
      {safe ? (
        <Image src={safe} alt="" fill sizes={size === 96 ? "(min-width: 640px) 96px, 80px" : "64px"} className="object-cover" />
      ) : (
        <span aria-hidden="true" className="flex size-full items-center justify-center text-subtle">
          <ImageOff className="size-5" />
        </span>
      )}
    </div>
  );
}
