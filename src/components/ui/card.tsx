import type { HTMLAttributes } from "react";
import { cn } from "@/lib/ui/cn";

type DivProps = HTMLAttributes<HTMLDivElement>;

/** Ruhige Flaeche mit feinem Rahmen. `interactive` hebt die Karte beim Ueberfahren leicht an. */
export function Card({ className, interactive = false, ...props }: DivProps & { interactive?: boolean }) {
  return (
    <div
      className={cn(
        "rounded-xl border border-border bg-surface text-foreground shadow-xs",
        interactive && "transition-[box-shadow,border-color,transform] duration-200 ease-out-soft hover:-translate-y-0.5 hover:border-border-strong hover:shadow-md",
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: DivProps) {
  return <div className={cn("flex flex-col gap-1 p-6 pb-0", className)} {...props} />;
}

type HeadingLevel = "h2" | "h3" | "h4";

export function CardTitle({ className, as: Tag = "h3", ...props }: HTMLAttributes<HTMLHeadingElement> & { as?: HeadingLevel }) {
  return <Tag className={cn("text-base leading-snug font-semibold text-foreground", className)} {...props} />;
}

export function CardDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-sm text-muted-foreground", className)} {...props} />;
}

export function CardContent({ className, ...props }: DivProps) {
  return <div className={cn("p-6", className)} {...props} />;
}

export function CardFooter({ className, ...props }: DivProps) {
  return <div className={cn("flex flex-wrap items-center gap-3 border-t border-border px-6 py-4", className)} {...props} />;
}
