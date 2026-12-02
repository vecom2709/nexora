import type { HTMLAttributes, ReactNode, TdHTMLAttributes, ThHTMLAttributes } from "react";
import { cn } from "@/lib/ui/cn";

export type TableProps = HTMLAttributes<HTMLTableElement> & {
  /** Klassen des scrollbaren Rahmens. */
  wrapperClassName?: string;
  /** Name des scrollbaren Bereichs fuer Screenreader (z. B. "Bestellungen"). */
  label?: string;
};

/** Tabelle in einem horizontal scrollbaren, per Tastatur erreichbaren Rahmen. */
export function Table({ className, wrapperClassName, label, ...props }: TableProps) {
  return (
    <div className={cn("w-full overflow-x-auto rounded-xl border border-border bg-surface", wrapperClassName)} tabIndex={0} role="group" aria-label={label}>
      <table className={cn("w-full border-collapse text-left text-sm", className)} {...props} />
    </div>
  );
}

export function TableCaption({ className, ...props }: HTMLAttributes<HTMLTableCaptionElement>) {
  return <caption className={cn("caption-bottom px-4 py-3 text-left text-sm text-muted-foreground", className)} {...props} />;
}

export function TableHeader({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className={cn("border-b border-border bg-muted/60", className)} {...props} />;
}

export function TableBody({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={cn("[&>tr:last-child]:border-b-0", className)} {...props} />;
}

export function TableFooter({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return <tfoot className={cn("border-t border-border bg-muted/60 font-medium", className)} {...props} />;
}

export function TableRow({ className, ...props }: HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={cn("border-b border-border transition-colors duration-100 hover:bg-muted/40", className)} {...props} />;
}

type Align = "left" | "right" | "center";
const alignClasses: Record<Align, string> = { left: "text-left", right: "text-right", center: "text-center" };

export function TableHead({ className, align = "left", scope = "col", ...props }: ThHTMLAttributes<HTMLTableCellElement> & { align?: Align }) {
  return (
    <th
      scope={scope}
      className={cn("h-11 px-4 text-xs font-semibold tracking-wide whitespace-nowrap text-muted-foreground uppercase", alignClasses[align], className)}
      {...props}
    />
  );
}

export function TableCell({ className, align = "left", ...props }: TdHTMLAttributes<HTMLTableCellElement> & { align?: Align }) {
  return <td className={cn("px-4 py-3 align-middle text-foreground", alignClasses[align], className)} {...props} />;
}

/** Zeile fuer "keine Eintraege". */
export function TableEmpty({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-4 py-12 text-center text-sm text-muted-foreground">
        {children}
      </td>
    </tr>
  );
}
