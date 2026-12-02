import { useTranslations } from "next-intl";
import { Check } from "lucide-react";
import { cn } from "@/lib/ui/cn";
import { ORDER_PROGRESS_STEPS } from "./totals";

/**
 * Fortschritt einer Bestellung als geordnete Liste: bestellt, bezahlt, in Bearbeitung, versendet, zugestellt.
 * `completed` = Anzahl abgeschlossener Schritte (siehe completedProgressSteps). Der Stand steht auch als Text da,
 * nicht nur als Farbe.
 */
export function OrderProgress({ completed }: { completed: number }) {
  const t = useTranslations("order");
  const total = ORDER_PROGRESS_STEPS.length;

  return (
    <ol aria-label={t("progress.label")} className="grid grid-cols-1 gap-3 sm:grid-cols-5 sm:gap-2">
      {ORDER_PROGRESS_STEPS.map((step, index) => {
        const done = index < completed;
        const current = index === completed - 1;
        return (
          <li
            key={step}
            aria-current={current ? "step" : undefined}
            className="flex items-center gap-3 sm:flex-col sm:items-stretch sm:gap-3"
          >
            <span aria-hidden="true" className={cn("hidden h-1 rounded-full sm:block", done ? "bg-accent" : "bg-border")} />
            <span className="flex items-center gap-2.5">
              <span
                aria-hidden="true"
                className={cn(
                  "flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold tabular-nums",
                  done ? "border-accent bg-accent text-accent-foreground" : "border-border-strong bg-surface text-muted-foreground",
                )}
              >
                {done ? <Check className="size-3.5" /> : index + 1}
              </span>
              <span className={cn("text-sm", done ? "font-medium text-foreground" : "text-muted-foreground")}>
                {t(`progress.steps.${step}`)}
                <span className="sr-only">
                  {" – "}
                  {done ? t("progress.done") : t("progress.open")}
                </span>
              </span>
            </span>
          </li>
        );
      })}
      <li className="sr-only">{t("progress.summary", { done: Math.min(completed, total), total })}</li>
    </ol>
  );
}
