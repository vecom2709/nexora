import { readMedia } from "@/server/media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Auslieferung der Bilder aus der Medienbibliothek. Die Namen sind zufaellig und unveraenderlich
 * (ein neues Bild bekommt immer einen neuen Namen), deshalb duerfen Browser und Caddy sie dauerhaft zwischenspeichern.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }): Promise<Response> {
  const { file } = await params;
  const data = await readMedia(file);
  if (!data) {
    return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
  return new Response(new Uint8Array(data), {
    status: 200,
    headers: {
      "Content-Type": "image/webp",
      "Content-Length": String(data.byteLength),
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    },
  });
}
