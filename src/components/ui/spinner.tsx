import { cn } from "@/lib/ui/cn";

type SpinnerProps = {
  /** Text fuer Screenreader. Leer lassen (""), wenn der Spinner rein dekorativ neben einem Text steht. */
  label?: string;
  className?: string;
};

/** Ladeanzeige. Standardgroesse 1em - passt sich der Schriftgroesse der Umgebung an. */
export function Spinner({ label = "Wird geladen …", className }: SpinnerProps) {
  const decorative = label === "";
  return (
    <span
      role={decorative ? undefined : "status"}
      aria-hidden={decorative ? true : undefined}
      className={cn("inline-flex size-[1em] shrink-0 items-center justify-center", className)}
    >
      <svg viewBox="0 0 24 24" fill="none" className="size-full animate-spin" aria-hidden="true" focusable="false">
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.5" opacity="0.25" />
        <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
      {decorative ? null : <span className="sr-only">{label}</span>}
    </span>
  );
}
