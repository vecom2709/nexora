"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { cn } from "@/lib/ui/cn";

export type ToastTone = "info" | "success" | "danger";

export type ToastInput = {
  title: string;
  description?: string;
  tone?: ToastTone;
  /** Anzeigedauer in Millisekunden; 0 = bleibt, bis sie geschlossen wird. Standard: 5000 (Fehler: 8000). */
  duration?: number;
};

type ToastEntry = Required<Pick<ToastInput, "title" | "tone" | "duration">> & { id: number; description?: string };

type ToastApi = {
  /** Zeigt eine Meldung und gibt deren ID zurueck. */
  toast: (input: ToastInput) => number;
  dismiss: (id: number) => void;
};

const ToastContext = createContext<ToastApi | null>(null);

/** Zugriff auf die Meldungen; nur unterhalb von <ToastProvider> (in beiden Layouts vorhanden). */
export function useToast(): ToastApi {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast() braucht einen <ToastProvider> weiter oben im Baum.");
  return context;
}

const MAX_VISIBLE = 4;

const icons = { info: Info, success: CircleCheck, danger: CircleAlert } as const;
const iconTone: Record<ToastTone, string> = { info: "text-info", success: "text-success", danger: "text-danger" };

function ToastItem({ entry, onDismiss, dismissLabel }: { entry: ToastEntry; onDismiss: (id: number) => void; dismissLabel: string }) {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (entry.duration <= 0 || paused) return;
    const timer = window.setTimeout(() => onDismiss(entry.id), entry.duration);
    return () => window.clearTimeout(timer);
  }, [entry.id, entry.duration, paused, onDismiss]);

  const Icon = icons[entry.tone];
  return (
    <div
      // Fehler unterbrechen (alert), alles andere wird hoeflich angesagt (status).
      role={entry.tone === "danger" ? "alert" : "status"}
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="pointer-events-auto flex w-full animate-slide-up items-start gap-3 rounded-lg border border-border bg-surface p-4 shadow-lg"
    >
      <Icon aria-hidden="true" className={cn("mt-0.5 size-5 shrink-0", iconTone[entry.tone])} />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold text-foreground">{entry.title}</p>
        {entry.description ? <p className="mt-0.5 text-muted-foreground">{entry.description}</p> : null}
      </div>
      <button
        type="button"
        onClick={() => onDismiss(entry.id)}
        aria-label={dismissLabel}
        className="-mt-1.5 -mr-1.5 inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground"
      >
        <X aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}

export type ToastProviderProps = {
  children: ReactNode;
  /** aria-label des Meldungsbereichs; Shop: t("a11y.notifications") aus "common". */
  regionLabel?: string;
  /** Beschriftung des Schliessen-Buttons; Shop: t("a11y.dismiss"). */
  dismissLabel?: string;
};

/** Stellt kurze Rueckmeldungen ("In den Warenkorb gelegt", "Gespeichert") bereit. */
export function ToastProvider({ children, regionLabel = "Benachrichtigungen", dismissLabel = "Meldung schließen" }: ToastProviderProps) {
  const [entries, setEntries] = useState<ToastEntry[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setEntries((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const toast = useCallback((input: ToastInput) => {
    const id = nextId.current++;
    const tone = input.tone ?? "info";
    const entry: ToastEntry = {
      id,
      title: input.title,
      description: input.description,
      tone,
      duration: input.duration ?? (tone === "danger" ? 8000 : 5000),
    };
    setEntries((current) => [...current, entry].slice(-MAX_VISIBLE));
    return id;
  }, []);

  const api = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <section
        aria-label={regionLabel}
        className="pointer-events-none fixed inset-x-0 bottom-0 z-[100] flex justify-center p-4 sm:justify-end sm:p-6"
      >
        <div className="flex w-full max-w-sm flex-col gap-2">
          {entries.map((entry) => (
            <ToastItem key={entry.id} entry={entry} onDismiss={dismiss} dismissLabel={dismissLabel} />
          ))}
        </div>
      </section>
    </ToastContext.Provider>
  );
}
