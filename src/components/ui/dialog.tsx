"use client";

import { useCallback, useEffect, useId, useRef, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject, type SyntheticEvent } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/ui/cn";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

type ModalHandlers = {
  onCancel: (event: SyntheticEvent<HTMLDialogElement>) => void;
  onClose: () => void;
  onClick: (event: MouseEvent<HTMLDialogElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDialogElement>) => void;
};

/**
 * Steuert ein natives <dialog> (ref vom Aufrufer) als modales Fenster: showModal()/close() passend zu `open`,
 * Escape und Klick auf den Hintergrund schliessen (ausser bei dismissible=false), Tab bleibt im Dialog,
 * die Seite dahinter scrollt nicht. Den Fokus gibt der Browser beim Schliessen an das ausloesende Element zurueck.
 */
export function useModalDialog(
  ref: RefObject<HTMLDialogElement | null>,
  open: boolean,
  onClose: () => void,
  dismissible = true,
): ModalHandlers {
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [ref, open]);

  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
    };
  }, [open]);

  const onCancel = useCallback(
    (event: SyntheticEvent<HTMLDialogElement>) => {
      // Schliessen laeuft ueber den Zustand des Aufrufers, nicht ueber den Browser.
      event.preventDefault();
      if (dismissible) onClose();
    },
    [dismissible, onClose],
  );

  const onNativeClose = useCallback(() => {
    if (open) onClose();
  }, [open, onClose]);

  const onClick = useCallback(
    (event: MouseEvent<HTMLDialogElement>) => {
      // Das <dialog> selbst hat kein Padding: ein Klick direkt darauf ist ein Klick auf den Hintergrund.
      if (dismissible && event.target === event.currentTarget) onClose();
    },
    [dismissible, onClose],
  );

  const onKeyDown = useCallback((event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== "Tab") return;
    const dialog = event.currentTarget;
    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (element) => element.getClientRects().length > 0,
    );
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) {
      event.preventDefault();
      return;
    }
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === dialog)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }, []);

  return { onCancel, onClose: onNativeClose, onClick, onKeyDown };
}

const closeButtonClasses =
  "inline-flex size-10 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground";

type DialogSize = "sm" | "md" | "lg" | "xl";
const dialogSizes: Record<DialogSize, string> = { sm: "max-w-sm", md: "max-w-lg", lg: "max-w-2xl", xl: "max-w-4xl" };

export type DialogProps = {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Aktionen am unteren Rand (rechtsbuendig). */
  footer?: ReactNode;
  size?: DialogSize;
  /** false: Schliessen nur ueber die Aktionen im Dialog (kein Escape, kein Klick daneben, kein X). */
  dismissible?: boolean;
  /** Beschriftung des Schliessen-Buttons; Shop: t("actions.close") aus "common". */
  closeLabel?: string;
  className?: string;
};

/** Modales Fenster auf Basis des nativen <dialog>-Elements. */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
  dismissible = true,
  closeLabel = "Schließen",
  className,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const modal = useModalDialog(ref, open, onClose, dismissible);
  const titleId = useId();
  const descriptionId = useId();

  return (
    <dialog
      ref={ref}
      onCancel={modal.onCancel}
      onClose={modal.onClose}
      onClick={modal.onClick}
      onKeyDown={modal.onKeyDown}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      className={cn(
        "m-auto w-[calc(100%-2rem)] rounded-xl border border-border bg-surface p-0 text-foreground shadow-xl open:animate-scale-in",
        "max-h-[calc(100dvh-2rem)] overflow-hidden",
        dialogSizes[size],
        className,
      )}
    >
      {open ? (
        <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
          <div className="flex items-start justify-between gap-4 px-6 pt-6">
            <div className="flex min-w-0 flex-col gap-1.5">
              <h2 id={titleId} className="text-lg leading-snug font-semibold">
                {title}
              </h2>
              {description ? (
                <p id={descriptionId} className="text-sm text-muted-foreground">
                  {description}
                </p>
              ) : null}
            </div>
            {dismissible ? (
              <button type="button" onClick={onClose} aria-label={closeLabel} className={cn(closeButtonClasses, "-mt-2 -mr-2")}>
                <X aria-hidden="true" className="size-5" />
              </button>
            ) : null}
          </div>
          {children ? <div className="overflow-y-auto px-6 py-5 text-sm">{children}</div> : <div className="h-5" />}
          {footer ? (
            <div className="flex flex-col-reverse gap-3 border-t border-border px-6 py-4 sm:flex-row sm:justify-end">{footer}</div>
          ) : null}
        </div>
      ) : null}
    </dialog>
  );
}

export type DrawerProps = {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  /** Seite, von der die Leiste hereinfaehrt. */
  side?: "left" | "right";
  closeLabel?: string;
  /** Titel nur fuer Screenreader. */
  hideTitle?: boolean;
  className?: string;
};

/** Seitlich einfahrende Leiste (mobiles Menue, Warenkorb, Filter) - ebenfalls ein modales <dialog>. */
export function Drawer({
  open,
  onClose,
  title,
  children,
  footer,
  side = "right",
  closeLabel = "Schließen",
  hideTitle = false,
  className,
}: DrawerProps) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const modal = useModalDialog(ref, open, onClose, true);
  const titleId = useId();

  return (
    <dialog
      ref={ref}
      onCancel={modal.onCancel}
      onClose={modal.onClose}
      onClick={modal.onClick}
      onKeyDown={modal.onKeyDown}
      aria-labelledby={titleId}
      className={cn(
        "my-0 h-dvh max-h-none w-[min(24rem,calc(100vw-2.5rem))] max-w-none border-border bg-surface p-0 text-foreground shadow-xl",
        side === "right" ? "mr-0 ml-auto border-l open:animate-slide-in-right" : "mr-auto ml-0 border-r open:animate-slide-in-left",
        className,
      )}
    >
      {open ? (
        <div className="flex h-full flex-col">
          <div className="flex items-center justify-between gap-4 border-b border-border px-5 py-3">
            <h2 id={titleId} className={cn("text-base font-semibold", hideTitle && "sr-only")}>
              {title}
            </h2>
            <button type="button" onClick={onClose} aria-label={closeLabel} className={cn(closeButtonClasses, "-mr-2 ml-auto")}>
              <X aria-hidden="true" className="size-5" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto px-5 py-5">{children}</div>
          {footer ? <div className="border-t border-border px-5 py-4">{footer}</div> : null}
        </div>
      ) : null}
    </dialog>
  );
}
