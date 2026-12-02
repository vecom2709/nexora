import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { runDueJobs, scheduleRecurring } from "@/server/jobs";

/** Fuer Hosting ohne Dauerprozess: ein externer Cron ruft diese Route je Minute auf. */
export const maxDuration = 60;

const JOB_LIMIT = 25;

function json(body: Record<string, unknown>, status: number): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** Zeitkonstanter Vergleich; das Hashen gleicht unterschiedliche Laengen aus. */
function secretsMatch(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

async function handle(request: Request): Promise<Response> {
  const secret = env().CRON_SECRET;
  // Ohne gesetztes Geheimnis ist die Route abgeschaltet - niemals offen.
  if (!secret) return json({ ok: false, error: "cron_not_configured" }, 503);

  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer (.+)$/.exec(header);
  if (!match?.[1] || !secretsMatch(match[1], secret)) return json({ ok: false, error: "unauthorized" }, 401);

  // Ein Fehler beim Einplanen darf die Verarbeitung faelliger Jobs nicht verhindern.
  let scheduled = true;
  try {
    await scheduleRecurring();
  } catch (err) {
    scheduled = false;
    console.error(JSON.stringify({ ts: new Date().toISOString(), level: "error", msg: "cron_schedule_failed", error: err instanceof Error ? err.message : String(err) }));
  }

  try {
    const processed = await runDueJobs({ limit: JOB_LIMIT, workerId: "cron" });
    return json({ ok: scheduled, scheduled, processed }, scheduled ? 200 : 500);
  } catch (err) {
    console.error(JSON.stringify({ ts: new Date().toISOString(), level: "error", msg: "cron_run_failed", error: err instanceof Error ? err.message : String(err) }));
    return json({ ok: false, scheduled, error: "run_failed" }, 500);
  }
}

export async function GET(request: Request): Promise<Response> {
  return handle(request);
}

export async function POST(request: Request): Promise<Response> {
  return handle(request);
}
