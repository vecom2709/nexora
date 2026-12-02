"use client";

import { useCallback, useEffect, useId, useRef, useState, type ElementType, type KeyboardEvent, type ReactNode } from "react";
import NextLink from "next/link";
import { Check } from "lucide-react";
import { cn } from "@/lib/ui/cn";

export type DropdownItem = {
  key: string;
  label: ReactNode;
  icon?: ReactNode;
  /** Aktion beim Auswaehlen ... */
  onSelect?: () => void;
  /** ... oder Ziel eines Links. */
  href?: string;
  disabled?: boolean;
  /** Rot hervorgehoben (z. B. Loeschen). */
  danger?: boolean;
  /** Markiert den aktuell gewaehlten Eintrag (Haken, aria-checked). */
  selected?: boolean;
  /** Sprachkuerzel des Eintrags (lang-Attribut), z. B. fuer Sprachnamen. */
  lang?: string;
};

export type DropdownProps = {
  /** Inhalt des Ausloesers (Text und/oder Icon). */
  trigger: ReactNode;
  /** aria-label des Ausloesers, wenn er nur ein Icon zeigt. */
  label?: string;
  items: DropdownItem[];
  align?: "start" | "end";
  /** Menue oeffnet nach oben (z. B. im Fussbereich). */
  side?: "bottom" | "top";
  triggerClassName?: string;
  className?: string;
  linkComponent?: ElementType;
};

const itemClasses =
  "flex w-full items-center gap-2.5 rounded-sm px-3 py-2 text-left text-sm text-foreground outline-none " +
  "transition-colors duration-100 focus-visible:bg-muted data-[active=true]:bg-muted " +
  "aria-disabled:pointer-events-none aria-disabled:opacity-50";

/**
 * Menue-Schaltflaeche nach dem ARIA-Muster "Menu Button": Pfeiltasten, Pos1/Ende, Escape,
 * Schliessen bei Klick ausserhalb; der Fokus kehrt zum Ausloeser zurueck.
 */
export function Dropdown({
  trigger,
  label,
  items,
  align = "end",
  side = "bottom",
  triggerClassName,
  className,
  linkComponent: LinkComponent = NextLink,
}: DropdownProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const itemRefs = useRef<(HTMLElement | null)[]>([]);
  const menuId = useId();

  const enabledIndexes = items.flatMap((item, index) => (item.disabled ? [] : [index]));

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    setActiveIndex(-1);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  const openAt = useCallback((index: number) => {
    setOpen(true);
    setActiveIndex(index);
  }, []);

  useEffect(() => {
    if (open && activeIndex >= 0) itemRefs.current[activeIndex]?.focus();
  }, [open, activeIndex]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && event.target instanceof Node && !rootRef.current.contains(event.target)) close(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, close]);

  const move = (direction: 1 | -1) => {
    if (enabledIndexes.length === 0) return;
    const position = enabledIndexes.indexOf(activeIndex);
    const next = position === -1 ? (direction === 1 ? 0 : enabledIndexes.length - 1) : (position + direction + enabledIndexes.length) % enabledIndexes.length;
    setActiveIndex(enabledIndexes[next] ?? -1);
  };

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openAt(enabledIndexes[0] ?? -1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      openAt(enabledIndexes[enabledIndexes.length - 1] ?? -1);
    }
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        move(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        move(-1);
        break;
      case "Home":
        event.preventDefault();
        setActiveIndex(enabledIndexes[0] ?? -1);
        break;
      case "End":
        event.preventDefault();
        setActiveIndex(enabledIndexes[enabledIndexes.length - 1] ?? -1);
        break;
      case "Escape":
        event.preventDefault();
        close(true);
        break;
      case "Tab":
        close(false);
        break;
      default:
        break;
    }
  };

  const hasSelection = items.some((item) => item.selected !== undefined);

  return (
    <div ref={rootRef} className={cn("relative inline-block", className)}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={label}
        onClick={() => (open ? close(false) : openAt(-1))}
        onKeyDown={onTriggerKeyDown}
        className={cn(
          "inline-flex h-10 items-center justify-center gap-2 rounded-md px-3 text-sm font-medium text-foreground transition-colors duration-150 hover:bg-muted aria-expanded:bg-muted",
          triggerClassName,
        )}
      >
        {trigger}
      </button>
      {open ? (
        <div
          id={menuId}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKeyDown}
          className={cn(
            "absolute z-50 min-w-44 animate-fade-in rounded-lg border border-border bg-surface p-1 shadow-lg",
            align === "end" ? "right-0" : "left-0",
            side === "bottom" ? "top-full mt-1.5" : "bottom-full mb-1.5",
          )}
        >
          {items.map((item, index) => {
            const role = hasSelection ? "menuitemradio" : "menuitem";
            const content = (
              <>
                {item.icon ? (
                  <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-4">
                    {item.icon}
                  </span>
                ) : null}
                <span className="min-w-0 flex-1 truncate" lang={item.lang}>
                  {item.label}
                </span>
                {hasSelection ? (
                  <Check aria-hidden="true" className={cn("size-4 shrink-0 text-accent", !item.selected && "invisible")} />
                ) : null}
              </>
            );
            const shared = {
              role,
              tabIndex: -1,
              "aria-disabled": item.disabled ? true : undefined,
              "aria-checked": hasSelection ? item.selected === true : undefined,
              "data-active": activeIndex === index,
              className: cn(itemClasses, item.danger && "text-danger"),
              onPointerEnter: () => {
                if (!item.disabled) setActiveIndex(index);
              },
            } as const;
            const setRef = (element: HTMLElement | null) => {
              itemRefs.current[index] = element;
            };
            if (item.href && !item.disabled) {
              return (
                <LinkComponent
                  key={item.key}
                  ref={setRef}
                  href={item.href}
                  {...shared}
                  onClick={() => {
                    item.onSelect?.();
                    close(false);
                  }}
                >
                  {content}
                </LinkComponent>
              );
            }
            return (
              <button
                key={item.key}
                ref={setRef}
                type="button"
                {...shared}
                onClick={() => {
                  if (item.disabled) return;
                  close(true);
                  item.onSelect?.();
                }}
              >
                {content}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
