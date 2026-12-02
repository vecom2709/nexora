import { serializeJsonLd } from "./listing";

/**
 * Strukturierte Daten als Datenblock. Ein <script type="application/ld+json"> wird vom Browser nicht ausgefuehrt
 * und faellt deshalb nicht unter script-src der Content-Security-Policy - eine Nonce ist nicht noetig.
 * React wuerde Text in <script> HTML-kodieren (und damit das JSON zerstoeren); deshalb wird das bereits
 * serialisierte JSON direkt gesetzt. serializeJsonLd kodiert "<", ">" und "&" als \uXXXX, sodass Inhalte aus
 * der Datenbank das Element nicht verlassen koennen.
 */
export function JsonLd({ data }: { data: Record<string, unknown> }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }} />;
}
