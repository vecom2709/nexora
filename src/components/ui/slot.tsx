import { cloneElement, isValidElement, type HTMLAttributes, type ReactElement, type ReactNode } from "react";
import { cn } from "@/lib/ui/cn";

type SlotProps = HTMLAttributes<HTMLElement> & { children?: ReactNode };

/**
 * Reicht Klassen und Attribute an genau ein Kindelement weiter (Grundlage fuer `asChild`).
 * Eigene Props des Kindes haben Vorrang; Klassen werden zusammengefuehrt.
 */
export function Slot({ children, className, ...props }: SlotProps) {
  if (!isValidElement(children)) {
    throw new Error("Slot erwartet genau ein React-Element als Kind.");
  }
  const child = children as ReactElement<{ className?: string }>;
  return cloneElement(child, {
    ...props,
    ...child.props,
    className: cn(className, child.props.className),
  });
}
