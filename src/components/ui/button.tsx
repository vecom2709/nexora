import type { ButtonHTMLAttributes, Ref } from "react";
import { cn } from "@/lib/ui/cn";
import { Slot } from "./slot";
import { Spinner } from "./spinner";

export type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "danger" | "link";
export type ButtonSize = "sm" | "md" | "lg" | "icon";

const base =
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md font-medium whitespace-nowrap select-none " +
  "transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-out-soft " +
  "active:translate-y-px disabled:pointer-events-none disabled:opacity-50 " +
  "aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:shrink-0";

const variants: Record<ButtonVariant, string> = {
  primary: "bg-accent font-semibold tracking-[0.01em] text-accent-foreground shadow-xs hover:bg-accent-hover",
  secondary: "bg-foreground text-background shadow-xs hover:bg-foreground/85",
  outline: "border border-border-strong bg-transparent text-foreground hover:bg-muted",
  ghost: "bg-transparent text-foreground hover:bg-muted",
  danger: "bg-danger text-danger-foreground shadow-xs hover:bg-danger-hover",
  link: "rounded-xs text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover active:translate-y-0",
};

const sizes: Record<ButtonSize, string> = {
  sm: "h-9 px-3.5 text-sm",
  md: "h-11 px-5 text-sm",
  lg: "h-12 px-7 text-base",
  icon: "size-11",
};

/** Klassen eines Buttons - z. B. fuer Links, die wie Buttons aussehen sollen. */
export function buttonVariants(
  opts: { variant?: ButtonVariant; size?: ButtonSize; fullWidth?: boolean; className?: string } = {},
): string {
  const variant = opts.variant ?? "primary";
  return cn(
    base,
    variants[variant],
    variant === "link" ? "h-auto p-0" : sizes[opts.size ?? "md"],
    opts.fullWidth && "w-full",
    opts.className,
  );
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Zeigt eine Ladeanzeige und sperrt den Button. */
  loading?: boolean;
  /**
   * Screenreader-Text waehrend des Ladens (uebersetzt, z. B. common a11y.loading).
   * Ohne Angabe ist der Spinner rein dekorativ; der Ladezustand wird sprachneutral ueber aria-busy gemeldet.
   */
  loadingLabel?: string;
  fullWidth?: boolean;
  /** Rendert das einzige Kind (z. B. <Link>) mit dem Aussehen des Buttons. */
  asChild?: boolean;
  ref?: Ref<HTMLButtonElement>;
};

/**
 * Schaltflaeche. Reine Icon-Buttons (size="icon") brauchen ein aria-label.
 * Als Link: <Button asChild><Link href="/cart">Zum Warenkorb</Link></Button>
 */
export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  loadingLabel = "",
  fullWidth = false,
  asChild = false,
  className,
  children,
  disabled,
  type,
  ref,
  ...props
}: ButtonProps) {
  const classes = buttonVariants({ variant, size, fullWidth, className });

  if (asChild) {
    const inactive = disabled || loading;
    return (
      <Slot className={classes} aria-disabled={inactive ? true : undefined} aria-busy={loading ? true : undefined}>
        {children}
      </Slot>
    );
  }

  return (
    <button
      ref={ref}
      type={type ?? "button"}
      className={classes}
      disabled={disabled || loading}
      aria-busy={loading ? true : undefined}
      {...props}
    >
      {loading ? <Spinner label={loadingLabel} /> : null}
      {children}
    </button>
  );
}
