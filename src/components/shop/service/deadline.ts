import "server-only";
import { getFormatter, getTranslations } from "next-intl/server";
import type { Locale } from "@/lib/countries";
import type { ReturnEligibility } from "@/server/service";

/** Uebersetzter Hinweis zur Widerrufsfrist (Datum in der Sprache der Seite). */
export async function returnDeadlineText(eligibility: ReturnEligibility, locale: Locale): Promise<string> {
  const [t, format] = await Promise.all([getTranslations({ locale, namespace: "account" }), getFormatter({ locale })]);
  if (eligibility.blockers.length > 0) return t("returns.form.notPossible");
  if (!eligibility.withdrawalDeadline) return t("returns.form.deadlineStarts", { days: eligibility.withdrawalDays });
  const date = format.dateTime(eligibility.withdrawalDeadline, { dateStyle: "long" });
  return eligibility.withdrawalOpen ? t("returns.form.deadline", { date }) : t("returns.form.deadlineExpired", { date });
}
