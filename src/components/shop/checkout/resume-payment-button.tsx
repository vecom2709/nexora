"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { resumePaymentAction } from "@/app/[locale]/order/actions";
import { FormMessage } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useShopErrorMessage } from "./use-shop-error";

/** Fuehrt eine noch unbezahlte Bestellung erneut zur Zahlungsseite. Bei Erfolg leitet die Action weiter. */
export function ResumePaymentButton({ number, token }: { number: string; token: string }) {
  const t = useTranslations("order");
  const translateError = useShopErrorMessage();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const pay = () => {
    setError(null);
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof resumePaymentAction>>;
      try {
        result = await resumePaymentAction({ number, token });
      } catch {
        result = { ok: false, code: "network" };
      }
      if (result && !result.ok) setError(translateError(result.code));
    });
  };

  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button onClick={pay} loading={pending} loadingLabel={t("unpaid.redirecting")}>
          {t("unpaid.action")}
        </Button>
      </div>
      <FormMessage>{error}</FormMessage>
    </div>
  );
}
