"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { errorMessageKey } from "@/lib/ui/errors";
import { isCheckoutErrorCode } from "./error-codes";

/**
 * Uebersetzt Fehlercodes der Warenkorb- und Kassen-Actions: zuerst die Codes dieses Bereichs
 * (Namensraum "checkout", errors.<code>), sonst der allgemeine Namensraum "errors".
 */
export function useShopErrorMessage(): (code: string) => string {
  const tErrors = useTranslations("errors");
  const tCheckout = useTranslations("checkout");
  return useCallback(
    (code: string) => (isCheckoutErrorCode(code) ? tCheckout(`errors.${code}`) : tErrors(errorMessageKey(code))),
    [tErrors, tCheckout],
  );
}
