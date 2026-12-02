"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useRouter } from "@/i18n/navigation";

const POLL_INTERVAL_MS = 3000;
const POLL_MAX_MS = 60_000;

/**
 * Rueckkehr von der Zahlungsseite, waehrend die Bestaetigung des Zahlungsanbieters (Webhook) noch aussteht:
 * laedt die Bestellseite alle 3 Sekunden neu, hoechstens 60 Sekunden lang. Sobald der Server die Bestellung
 * als bezahlt liefert, rendert die Seite diese Komponente nicht mehr. Hier wird nichts als bezahlt markiert.
 */
export function PaymentPending() {
  const t = useTranslations("order");
  const router = useRouter();
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    if (timedOut) return;
    const startedAt = Date.now();
    const interval = window.setInterval(() => {
      if (Date.now() - startedAt >= POLL_MAX_MS) {
        window.clearInterval(interval);
        setTimedOut(true);
        return;
      }
      // Im Hintergrund-Tab nicht abfragen; beim Zurueckkehren laeuft das Intervall weiter.
      if (document.visibilityState === "visible") router.refresh();
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [router, timedOut]);

  if (timedOut) {
    return (
      <Alert
        tone="warning"
        live
        title={t("pending.timeoutTitle")}
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setTimedOut(false);
              router.refresh();
            }}
          >
            {t("pending.refresh")}
          </Button>
        }
      >
        {t("pending.timeoutText")}
      </Alert>
    );
  }

  return (
    <div role="status" className="flex items-start gap-3 rounded-lg border border-info/30 bg-info-soft p-4 text-sm">
      <Spinner label="" className="mt-0.5 size-5 shrink-0 text-info" />
      <div className="flex min-w-0 flex-col gap-1">
        <p className="font-semibold text-info">{t("pending.title")}</p>
        <p className="text-foreground">{t("pending.text")}</p>
      </div>
    </div>
  );
}
