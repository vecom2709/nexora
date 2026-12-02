import "server-only";
import type { NotifyModule } from "@/server/contracts";

/**
 * Meldung an den Betreiber ueber das Notify-Modul (Telegram/E-Mail laut Einstellungen).
 * Wirft nie: ein nicht verbundener Kanal oder ein Fehler des Notify-Moduls darf ein Ticket nicht verhindern.
 * Nur ausserhalb von Transaktionen aufrufen (das Notify-Modul liest Einstellungen).
 */
async function loadNotify(): Promise<Pick<NotifyModule, "notifyAdmin">> {
  return import("@/server/notify");
}

export async function notifyOperator(kind: string, data: Record<string, unknown>): Promise<void> {
  try {
    const notify = await loadNotify();
    await notify.notifyAdmin(kind, data);
  } catch (error) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "error",
        msg: "service_notify_failed",
        kind,
        error: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300),
      }),
    );
  }
}
