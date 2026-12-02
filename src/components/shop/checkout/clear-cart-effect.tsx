"use client";

import { useEffect, useRef } from "react";
import { clearCartAfterPaymentAction } from "@/app/[locale]/order/actions";
import { useRouter } from "@/i18n/navigation";

/**
 * Entfernt nach bezahlter Bestellung das Warenkorb-Cookie (Server Action; die Berechtigung prueft die Action).
 * Rendert nichts. Wurde das Cookie entfernt, wird die Seite neu geladen, damit der Zaehler in der Kopfzeile stimmt.
 */
export function ClearCartEffect({ number, token }: { number: string; token: string | null }) {
  const router = useRouter();
  const done = useRef(false);

  useEffect(() => {
    if (done.current) return;
    done.current = true;
    void clearCartAfterPaymentAction({ number, token })
      .then((result) => {
        if (result.ok && result.data.cleared) router.refresh();
      })
      .catch(() => {
        // Ohne Verbindung bleibt das Cookie stehen; der Warenkorb selbst ist serverseitig bereits geleert.
      });
  }, [number, token, router]);

  return null;
}
