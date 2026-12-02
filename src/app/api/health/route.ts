import { sql } from "drizzle-orm";
import { getDb } from "@/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TIMEOUT_MS = 3_000;

function respond(ok: boolean): Response {
  return Response.json(
    { status: ok ? "ok" : "unavailable" },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}

async function pingDatabase(): Promise<void> {
  const db = await getDb();
  await db.execute(sql`select 1`);
}

/**
 * Lebenszeichen fuer Container-Healthcheck, Reverse Proxy und Monitoring.
 * Prueft nur, ob die Datenbank antwortet. Die Antwort enthaelt bewusst keine Details
 * (keine Version, keine Fehlermeldung); die Ursache steht ausschliesslich im Serverprotokoll.
 */
export async function GET(): Promise<Response> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      pingDatabase(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS);
      }),
    ]);
    return respond(true);
  } catch (err) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "error",
        msg: "health_check_failed",
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return respond(false);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
