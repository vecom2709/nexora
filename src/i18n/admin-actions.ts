"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { setAdminLocale } from "@/server/auth";

const schema = z.object({ locale: z.enum(["de", "it"]) });

/**
 * Server Action: Verwaltungssprache umschalten (Deutsch/Italienisch).
 * Prueft die Sitzung (jede Backoffice-Rolle), speichert users.admin_locale, setzt das Cookie admin_locale
 * und schreibt einen Audit-Eintrag (user.admin_locale_changed).
 *
 * Verwendung als Formular-Action: <form action={setAdminLocaleAction}><input type="hidden" name="locale" value="it" />...
 * oder mit useActionState(setAdminLocaleAction, null).
 */
export async function setAdminLocaleAction(_previous: ActionResult<{ locale: "de" | "it" }> | null, formData: FormData): Promise<ActionResult<{ locale: "de" | "it" }>> {
  return runAction(async () => {
    const { locale } = schema.parse({ locale: formData.get("locale") });
    await setAdminLocale(locale);
    revalidatePath("/admin", "layout");
    return { locale };
  });
}
