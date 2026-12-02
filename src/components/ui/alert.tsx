import type { ReactNode } from "react";
import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/ui/cn";
import { adminErrorMessage } from "@/lib/ui/errors";
import type { ActionResult } from "@/lib/ui/action";

export type AlertTone = "info" | "success" | "warning" | "danger";

const toneClasses: Record<AlertTone, string> = {
  info: "border-info/30 bg-info-soft text-info",
  success: "border-success/30 bg-success-soft text-success",
  warning: "border-warning/30 bg-warning-soft text-warning",
  danger: "border-danger/30 bg-danger-soft text-danger",
};

const icons: Record<AlertTone, typeof Info> = {
  info: Info,
  success: CircleCheck,
  warning: TriangleAlert,
  danger: CircleAlert,
};

export type AlertProps = {
  tone?: AlertTone;
  title?: ReactNode;
  children?: ReactNode;
  /** Aktionen unter dem Text. */
  action?: ReactNode;
  /**
   * true: Hinweis wird beim Erscheinen vorgelesen (role="alert" bei danger/warning, sonst role="status").
   * Fuer statische Hinweise, die schon beim Laden der Seite da sind, false lassen.
   */
  live?: boolean;
  className?: string;
};

/** Hinweisbox. Die Bedeutung steckt in Icon und Text, nicht nur in der Farbe. */
export function Alert({ tone = "info", title, children, action, live = false, className }: AlertProps) {
  const Icon = icons[tone];
  const role = live ? (tone === "danger" || tone === "warning" ? "alert" : "status") : undefined;
  return (
    <div role={role} className={cn("flex gap-3 rounded-lg border p-4 text-sm", toneClasses[tone], className)}>
      <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className="text-foreground">{children}</div> : null}
        {action ? <div className="mt-2 flex flex-wrap gap-3">{action}</div> : null}
      </div>
    </div>
  );
}

export type FormMessageProps = {
  tone?: "danger" | "success" | "info";
  children?: ReactNode;
  id?: string;
  className?: string;
};

/**
 * Rueckmeldung eines Formulars als Live-Region. Bleibt im DOM, auch wenn leer -
 * so lesen Screenreader die Meldung zuverlaessig vor, sobald sie erscheint.
 */
export function FormMessage({ tone = "danger", children, id, className }: FormMessageProps) {
  const hasContent = children !== undefined && children !== null && children !== false && children !== "";
  const Icon = tone === "danger" ? CircleAlert : tone === "success" ? CircleCheck : Info;
  return (
    <div id={id} role={tone === "danger" ? "alert" : "status"} aria-live={tone === "danger" ? "assertive" : "polite"}>
      {hasContent ? (
        <p
          className={cn(
            "flex items-start gap-2 rounded-md px-3 py-2.5 text-sm font-medium",
            tone === "danger" && "bg-danger-soft text-danger",
            tone === "success" && "bg-success-soft text-success",
            tone === "info" && "bg-info-soft text-info",
            className,
          )}
        >
          <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>{children}</span>
        </p>
      ) : null}
    </div>
  );
}

export type ActionMessageProps = {
  /** Ergebnis der Server Action (z. B. aus useActionState); null/undefined = noch nichts gesendet. */
  result: ActionResult<unknown> | null | undefined;
  /** Text bei Erfolg; ohne Angabe wird bei Erfolg nichts angezeigt. */
  success?: ReactNode;
  /**
   * Uebersetzt einen Fehlercode. Shop: Rueckgabe von useErrorMessage() uebergeben.
   * Ohne Angabe: deutsche Meldung (Verwaltung).
   */
  translate?: (code: string, message?: string) => string;
  className?: string;
};

/** Zeigt das Ergebnis einer Server Action als Formularmeldung. */
export function ActionMessage({ result, success, translate, className }: ActionMessageProps) {
  if (!result) return <FormMessage className={className} />;
  if (result.ok) {
    return (
      <FormMessage tone="success" className={className}>
        {success}
      </FormMessage>
    );
  }
  const formErrors = result.fieldErrors?._form;
  const text = formErrors?.length ? formErrors.join(" ") : (translate ?? adminErrorMessage)(result.code, result.message);
  return (
    <FormMessage tone="danger" className={className}>
      {text}
    </FormMessage>
  );
}
