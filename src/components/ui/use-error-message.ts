"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { errorMessageKey } from "@/lib/ui/errors";

/**
 * Shop: uebersetzt Fehlercodes (ActionResult.code / DomainError.code) in die aktuelle Sprache.
 * const translate = useErrorMessage();  translate("out_of_stock")
 * Unbekannte Codes liefern den allgemeinen Fallback-Text. Nur unterhalb des Sprach-Layouts verwenden.
 */
export function useErrorMessage(): (code: string) => string {
  const t = useTranslations("errors");
  return useCallback((code: string) => t(errorMessageKey(code)), [t]);
}
