import { toParagraphs } from "./listing";

/** Produktbeschreibung als reiner Text: Leerzeilen trennen Absaetze, einfache Umbrueche bleiben erhalten. Kein HTML. */
export function ProductDescription({ text, className }: { text: string; className?: string }) {
  const paragraphs = toParagraphs(text);
  if (paragraphs.length === 0) return null;
  return (
    <div className={className}>
      {paragraphs.map((paragraph, index) => (
        <p key={index} className="text-base leading-relaxed whitespace-pre-line text-muted-foreground [&+p]:mt-4">
          {paragraph}
        </p>
      ))}
    </div>
  );
}
