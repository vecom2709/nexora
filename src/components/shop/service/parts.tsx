import { Bot, Headset, Info, UserRound } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import type { Locale } from "@/lib/countries";
import { cn } from "@/lib/ui/cn";
import type { Tone } from "@/lib/ui/status";
import type { ReturnStatus, TicketMessageView, TicketStatus } from "@/server/contracts";

export const TICKET_TONES: Record<TicketStatus, Tone> = {
  open: "info",
  waiting_customer: "warning",
  waiting_staff: "accent",
  resolved: "success",
  closed: "neutral",
};

export const RETURN_TONES: Record<ReturnStatus, Tone> = {
  requested: "info",
  approved: "accent",
  rejected: "danger",
  received: "warning",
  refunded: "success",
  closed: "neutral",
};

export const PAYMENT_TONES: Record<string, Tone> = {
  pending: "warning",
  succeeded: "success",
  failed: "danger",
  refunded: "neutral",
  partially_refunded: "info",
};

export async function TicketStatusBadge({ status, locale }: { status: TicketStatus; locale: Locale }) {
  const t = await getTranslations({ locale, namespace: "account" });
  return (
    <Badge tone={TICKET_TONES[status]} dot>
      {t(`support.statuses.${status}`)}
    </Badge>
  );
}

export async function ReturnStatusBadge({ status, locale }: { status: ReturnStatus; locale: Locale }) {
  const t = await getTranslations({ locale, namespace: "account" });
  return (
    <Badge tone={RETURN_TONES[status]} dot>
      {t(`returns.statuses.${status}`)}
    </Badge>
  );
}

const AUTHOR_ICON = { customer: UserRound, staff: Headset, assistant: Bot, system: Info } as const;

/** Nachrichtenverlauf fuer Kunden (ohne interne Notizen; die liefert das Modul gar nicht erst). */
export async function TicketThread({ messages, locale }: { messages: TicketMessageView[]; locale: Locale }) {
  const [t, format] = await Promise.all([getTranslations({ locale, namespace: "account" }), getFormatter({ locale })]);
  const author = { customer: t("support.thread.you"), staff: t("support.thread.staff"), assistant: t("support.thread.assistant"), system: t("support.thread.system") };

  return (
    <ol className="flex flex-col gap-4" aria-label={t("support.thread.messages")}>
      {messages.map((message) => {
        const Icon = AUTHOR_ICON[message.authorType];
        const own = message.authorType === "customer";
        return (
          <li key={message.id} className={cn("flex flex-col gap-2 rounded-xl border p-4 sm:p-5", own ? "border-border bg-surface" : "border-transparent bg-accent-soft/60")}>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
              <span className="font-semibold text-foreground">{author[message.authorType]}</span>
              <time dateTime={message.createdAt.toISOString()} className="text-muted-foreground">
                {format.dateTime(message.createdAt, { dateStyle: "medium", timeStyle: "short" })}
              </time>
            </p>
            <p className="text-sm whitespace-pre-line break-words text-foreground">{message.body}</p>
            {message.attachments.length > 0 ? (
              <ul className="flex flex-wrap gap-2 text-sm">
                {message.attachments.map((attachment) => (
                  <li key={attachment.url}>
                    <a href={attachment.url} target="_blank" rel="noopener noreferrer nofollow" className="rounded-xs text-accent underline underline-offset-4">
                      {attachment.name}
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
