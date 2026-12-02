import { DomainError } from "@/server/contracts";
import { handleWebhook } from "@/server/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function respond(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** Stripe-Webhook. Der Rohtext wird unveraendert an die Signaturpruefung uebergeben. */
export async function POST(req: Request): Promise<Response> {
  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return respond(400, { error: "invalid_request" });
  }

  try {
    await handleWebhook(rawBody, req.headers.get("stripe-signature"));
    return respond(200, { received: true });
  } catch (error) {
    if (error instanceof DomainError && error.code === "invalid_signature") {
      return respond(400, { error: "invalid_signature" });
    }
    // Details nur ins Serverprotokoll; Stripe stellt bei 5xx erneut zu.
    const code = error instanceof DomainError ? error.code : "internal_error";
    console.error("[stripe-webhook] Verarbeitung fehlgeschlagen:", code, error instanceof Error ? error.message : error);
    return respond(500, { error: "processing_failed" });
  }
}
