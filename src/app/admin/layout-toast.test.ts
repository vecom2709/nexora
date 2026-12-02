import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadAdminNamespace } from "@/i18n/admin-messages";

describe("Meldungsbereich der Verwaltung", () => {
  it("hat Texte je Verwaltungssprache", async () => {
    const de = (await loadAdminNamespace("de", "common")) as { toast?: Record<string, string> };
    const it_ = (await loadAdminNamespace("it", "common")) as { toast?: Record<string, string> };
    expect(de.toast).toEqual({ region: "Benachrichtigungen", dismiss: "Meldung schließen" });
    expect(it_.toast).toEqual({ region: "Notifiche", dismiss: "Chiudi messaggio" });
  });

  it("das Wurzel-Layout uebergibt die uebersetzten Texte an den ToastProvider", () => {
    const source = readFileSync(path.join(process.cwd(), "src/app/admin/layout.tsx"), "utf8");
    expect(source).toMatch(/getAdminTranslations\("common", \{ locale \}\)/);
    expect(source).toMatch(/<ToastProvider regionLabel=\{t\("toast\.region"\)\} dismissLabel=\{t\("toast\.dismiss"\)\}>/);
  });
});
