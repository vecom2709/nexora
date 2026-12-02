"use client";

import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ExternalLink, MessageCircle, Send, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { cn } from "@/lib/ui/cn";
import { orderFields, useAssistantOrder } from "./order-context";

/**
 * Chat-Widget des regelbasierten Assistenten. Nicht aufdringlich: oeffnet sich nie von selbst, kein Ton,
 * keine Zaehler. Barrierefrei: Schaltflaeche mit aria-expanded, nicht modales Dialogfeld mit Titel,
 * Verlauf als role="log" (aria-live), Escape schliesst und gibt den Fokus zurueck.
 * Der Verlauf lebt nur im Arbeitsspeicher der Seite (kein Speichern im Browser).
 * Auf der Bestellseite gehen Bestellnummer und (bei Gaesten) Zugriffstoken mit jeder Frage im Request-Body mit
 * (siehe ./order-context); eine Abfrage von Bestellnummer + E-Mail gibt es nicht (kein Besitznachweis).
 */

type ChatLink = { label: string; href: string; external: boolean };
type ChatMessage = {
  id: number;
  role: "customer" | "assistant";
  text: string;
  links?: ChatLink[];
  sources?: { faqId: string; question: string }[];
  escalate?: boolean;
};

type AskResponse =
  | { ok: true; data: { answer: string; sources: { faqId: string; question: string }[]; escalate: boolean; links: ChatLink[] } }
  | { ok: false; code: string };
type EscalateResponse = { ok: true; data: { ticketNumber: string; answer: string } } | { ok: false; code: string; field?: string };

const ENDPOINT = "/api/assistant";

export function ChatWidget({ signedIn = false }: { signedIn?: boolean }) {
  const t = useTranslations("account");
  const tc = useTranslations("common");
  const locale = useLocale();
  const order = useAssistantOrder();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [escalation, setEscalation] = useState({ email: "", message: "" });
  const [escalated, setEscalated] = useState(false);
  const nextId = useRef(1);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const panelId = useId();

  const push = useCallback((message: Omit<ChatMessage, "id">) => {
    setMessages((current) => [...current, { ...message, id: nextId.current++ }]);
  }, []);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [messages]);

  const close = useCallback(() => {
    setOpen(false);
    buttonRef.current?.focus();
  }, []);

  const errorText = (code: string) => (code === "rate_limited" ? t("assistant.rateLimited") : t("assistant.error"));

  async function ask(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setEscalated(false);
    push({ role: "customer", text: trimmed });
    try {
      const response = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ask", question: trimmed, locale, ...orderFields(order) }),
      });
      const result = (await response.json()) as AskResponse;
      if (!result.ok) {
        push({ role: "assistant", text: errorText(result.code) });
      } else {
        push({
          role: "assistant",
          text: result.data.answer,
          links: result.data.links,
          sources: result.data.sources.length > 1 || result.data.escalate ? result.data.sources : [],
          escalate: result.data.escalate,
        });
        if (result.data.escalate) setEscalation((current) => ({ ...current, message: current.message || trimmed }));
      }
    } catch {
      push({ role: "assistant", text: t("assistant.error") });
    } finally {
      setBusy(false);
    }
  }

  async function escalate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const transcript = messages.slice(-12).map((m) => ({ role: m.role, text: m.text.slice(0, 2000) }));
      const response = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "escalate", locale, email: signedIn ? undefined : escalation.email, message: escalation.message, orderNumber: order?.orderNumber, transcript, website: "" }),
      });
      const result = (await response.json()) as EscalateResponse;
      if (result.ok) {
        push({ role: "assistant", text: result.data.answer });
        setEscalated(true);
        setEscalation({ email: "", message: "" });
      } else {
        push({ role: "assistant", text: result.code === "validation" ? t("assistant.invalidInput") : errorText(result.code) });
      }
    } catch {
      push({ role: "assistant", text: t("assistant.error") });
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question;
    setQuestion("");
    void ask(text);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sendet, Umschalt+Enter fuegt eine Zeile ein.
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  const last = messages.at(-1);
  const showEscalate = last?.role === "assistant" && last.escalate === true && !escalated;

  return (
    <div data-print-hidden className="pointer-events-none fixed right-4 bottom-4 z-40 flex flex-col items-end gap-3">
      {open ? (
        <div
          id={panelId}
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          onKeyDown={(event) => {
            if (event.key === "Escape") close();
          }}
          className="pointer-events-auto flex max-h-[min(38rem,calc(100dvh-6.5rem))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-lg motion-safe:animate-fade-in"
        >
          <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
            <div className="flex min-w-0 flex-col">
              <h2 id={titleId} className="text-base font-semibold text-foreground">
                {t("assistant.title")}
              </h2>
              <p className="text-xs text-muted-foreground">{t("assistant.subtitle")}</p>
            </div>
            <Button variant="ghost" size="sm" onClick={close} aria-label={t("assistant.close")} className="shrink-0">
              <X aria-hidden="true" className="size-4" />
            </Button>
          </div>

          <div ref={logRef} role="log" aria-live="polite" aria-label={t("assistant.log")} className="flex flex-1 flex-col gap-3 overflow-y-auto px-4 py-4">
            <p className="rounded-xl bg-muted px-3 py-2 text-sm text-foreground">{t("assistant.greeting")}</p>
            {messages.map((message) => (
              <div key={message.id} className={cn("flex flex-col gap-1.5", message.role === "customer" ? "items-end" : "items-start")}>
                <span className="sr-only">{message.role === "customer" ? t("assistant.you") : t("assistant.bot")}:</span>
                <p
                  className={cn(
                    "max-w-[90%] rounded-xl px-3 py-2 text-sm whitespace-pre-line break-words",
                    message.role === "customer" ? "bg-accent text-accent-foreground" : "bg-muted text-foreground",
                  )}
                >
                  {message.text}
                </p>
                {message.links && message.links.length > 0 ? (
                  <ul className="flex flex-wrap gap-2">
                    {message.links.map((link) =>
                      link.external ? (
                        <li key={link.href}>
                          <a href={link.href} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 rounded-xs text-sm font-medium text-accent underline underline-offset-4">
                            {link.label}
                            <ExternalLink aria-hidden="true" className="size-3.5" />
                            <span className="sr-only">{t("assistant.newWindow")}</span>
                          </a>
                        </li>
                      ) : (
                        <li key={link.href}>
                          <a href={link.href} className="rounded-xs text-sm font-medium text-accent underline underline-offset-4">
                            {link.label}
                          </a>
                        </li>
                      ),
                    )}
                  </ul>
                ) : null}
                {message.sources && message.sources.length > 0 ? (
                  <div className="flex flex-col gap-1">
                    <p className="text-xs text-muted-foreground">{t("assistant.sources")}</p>
                    <ul className="flex flex-col gap-1">
                      {message.sources.map((source) => (
                        <li key={source.faqId}>
                          <button type="button" onClick={() => void ask(source.question)} disabled={busy} className="rounded-xs text-left text-sm text-accent underline underline-offset-4 disabled:opacity-60">
                            {source.question}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            ))}
            {busy ? <p className="text-xs text-muted-foreground">{t("assistant.sending")}</p> : null}
          </div>

          {showEscalate ? (
            <form className="flex flex-col gap-2 border-t border-border px-4 py-3" onSubmit={escalate} aria-label={t("assistant.escalateTitle")}>
              <p className="text-sm font-medium text-foreground">{t("assistant.escalateTitle")}</p>
              {signedIn ? null : (
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                  {t("assistant.escalateEmail")}
                  <Input type="email" value={escalation.email} onChange={(e) => setEscalation((v) => ({ ...v, email: e.target.value }))} maxLength={254} required autoComplete="email" />
                </label>
              )}
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                {t("assistant.escalateMessage")}
                <Textarea value={escalation.message} onChange={(e) => setEscalation((v) => ({ ...v, message: e.target.value }))} rows={3} minLength={3} maxLength={3000} required />
              </label>
              <div>
                <Button type="submit" size="sm" variant="outline" loading={busy} loadingLabel={tc("a11y.loading")}>
                  {t("assistant.escalateSubmit")}
                </Button>
              </div>
            </form>
          ) : null}

          <form onSubmit={onSubmit} className="flex items-end gap-2 border-t border-border px-4 py-3">
            <label className="sr-only" htmlFor={`${panelId}-input`}>
              {t("assistant.inputLabel")}
            </label>
            <Textarea
              id={`${panelId}-input`}
              ref={inputRef}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={onKeyDown}
              rows={2}
              maxLength={1000}
              placeholder={t("assistant.placeholder")}
              className="min-h-0 flex-1 resize-none"
            />
            <Button type="submit" size="sm" loading={busy} loadingLabel={tc("a11y.loading")} disabled={question.trim() === ""} aria-label={t("assistant.send")}>
              <Send aria-hidden="true" className="size-4" />
            </Button>
          </form>
          <p className="border-t border-border px-4 py-2 text-[11px] leading-snug text-muted-foreground">{t("assistant.disclaimer")}</p>
        </div>
      ) : null}

      <button
        ref={buttonRef}
        type="button"
        onClick={() => (open ? close() : setOpen(true))}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={open ? t("assistant.close") : t("assistant.open")}
        className="pointer-events-auto flex size-12 items-center justify-center rounded-full border border-border bg-surface text-foreground shadow-md transition-colors duration-150 hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        {open ? <X aria-hidden="true" className="size-5" /> : <MessageCircle aria-hidden="true" className="size-5" />}
      </button>
    </div>
  );
}
