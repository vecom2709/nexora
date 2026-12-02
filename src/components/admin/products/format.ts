/** Anzeigeformate der Produktintelligenz in der Verwaltungssprache (de/it). Rein. */
import { formatMoney } from "@/lib/money";

const TIME_ZONE = "Europe/Rome";

export type IntlFormat = {
  money: (cents: number | null | undefined) => string;
  bp: (bp: number | null | undefined) => string;
  dateTime: (at: Date | string | null | undefined) => string;
  date: (at: Date | string | null | undefined) => string;
  language: (code: string) => string;
  country: (code: string) => string;
};

export function intlFormat(locale: "de" | "it"): IntlFormat {
  const tag = locale === "it" ? "it-IT" : "de-DE";
  const dateTime = new Intl.DateTimeFormat(tag, { timeZone: TIME_ZONE, dateStyle: "medium", timeStyle: "short" });
  const date = new Intl.DateTimeFormat(tag, { timeZone: TIME_ZONE, dateStyle: "medium" });
  const percent = new Intl.NumberFormat(tag, { style: "percent", maximumFractionDigits: 2 });
  const languages = new Intl.DisplayNames([tag], { type: "language" });
  const regions = new Intl.DisplayNames([tag], { type: "region" });
  const toDate = (at: Date | string) => (at instanceof Date ? at : new Date(at));
  const capitalize = (s: string) => s.charAt(0).toLocaleUpperCase(tag) + s.slice(1);
  return {
    money: (cents) => (cents === null || cents === undefined ? "–" : formatMoney(cents, tag)),
    bp: (bp) => (bp === null || bp === undefined ? "–" : percent.format(bp / 10000)),
    dateTime: (at) => (at ? dateTime.format(toDate(at)) : "–"),
    date: (at) => (at ? date.format(toDate(at)) : "–"),
    language: (code) => {
      try {
        return capitalize(languages.of(code) ?? code);
      } catch {
        return code;
      }
    },
    country: (code) => {
      try {
        return regions.of(code.toUpperCase()) ?? code;
      } catch {
        return code;
      }
    },
  };
}
