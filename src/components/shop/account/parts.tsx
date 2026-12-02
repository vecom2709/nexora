import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Container } from "@/components/ui/layout";
import { cn } from "@/lib/ui/cn";
import { countryName } from "@/lib/countries";

/** Zentrierte Karte fuer Anmeldung, Registrierung und die Seiten aus den Auth-Mails. */
export function AuthShell({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Container size="narrow" className="py-section">
      <div className="flex animate-fade-in flex-col gap-8">
        <header className="flex flex-col items-center gap-3 text-center">
          {eyebrow ? <p className="text-xs font-semibold tracking-eyebrow text-accent uppercase">{eyebrow}</p> : null}
          <h1 className="font-display text-3xl font-medium tracking-display text-foreground sm:text-4xl">{title}</h1>
          {description ? <p className="text-muted-foreground">{description}</p> : null}
        </header>
        <Card>
          <CardContent className="p-6 sm:p-8">{children}</CardContent>
        </Card>
      </div>
    </Container>
  );
}

/** Seitenkopf innerhalb des Kundenkontos. */
export function AccountPageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("flex flex-wrap items-end justify-between gap-x-6 gap-y-4", className)}>
      <div className="flex max-w-prose-wide flex-col gap-2">
        <h1 className="font-display text-3xl font-medium tracking-display text-foreground sm:text-4xl">{title}</h1>
        {description ? <p className="text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-3">{actions}</div> : null}
    </header>
  );
}

/** Abschnitt mit Ueberschrift innerhalb einer Kontoseite. */
export function AccountSection({
  id,
  title,
  description,
  children,
  className,
}: {
  id: string;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section aria-labelledby={id} className={cn("flex flex-col gap-5", className)}>
      <div className="flex flex-col gap-1">
        <h2 id={id} className="text-lg font-semibold text-foreground">
          {title}
        </h2>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

export type PostalAddress = {
  name: string;
  company?: string | null;
  line1: string;
  line2?: string | null;
  postalCode: string;
  city: string;
  province?: string | null;
  country: string;
  phone?: string | null;
};

/** Postanschrift als <address>; der Laendername erscheint in der Sprache der Seite. */
export function AddressBlock({ address, locale, className }: { address: PostalAddress; locale: string; className?: string }) {
  const cityLine = [address.postalCode, address.city, address.province ? `(${address.province})` : null].filter(Boolean).join(" ");
  return (
    <address className={cn("text-sm leading-6 text-muted-foreground not-italic", className)}>
      <span className="block font-medium text-foreground">{address.name}</span>
      {address.company ? <span className="block">{address.company}</span> : null}
      <span className="block">{address.line1}</span>
      {address.line2 ? <span className="block">{address.line2}</span> : null}
      <span className="block">{cityLine}</span>
      <span className="block">{countryName(address.country, locale)}</span>
      {address.phone ? <span className="mt-1 block tabular-nums">{address.phone}</span> : null}
    </address>
  );
}

/** Nur http(s)-Adressen werden verlinkt (Sendungsverfolgung stammt aus Lieferantendaten). */
export function safeExternalUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Browser und Betriebssystem aus dem User-Agent - grob, nur zur Wiedererkennung des Geraets. */
export function describeUserAgent(userAgent: string | null): { browser: string | null; system: string | null } {
  if (!userAgent) return { browser: null, system: null };
  const ua = userAgent;
  const browser = /Edg(?:e|A|iOS)?\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /SamsungBrowser\//.test(ua)
        ? "Samsung Internet"
        : /Firefox\/|FxiOS\//.test(ua)
          ? "Firefox"
          : /Chrome\/|CriOS\//.test(ua)
            ? "Chrome"
            : /Safari\//.test(ua)
              ? "Safari"
              : null;
  const system = /iPhone|iPad|iPod/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Windows/.test(ua)
        ? "Windows"
        : /Mac OS X|Macintosh/.test(ua)
          ? "macOS"
          : /CrOS/.test(ua)
            ? "ChromeOS"
            : /Linux/.test(ua)
              ? "Linux"
              : null;
  return { browser, system };
}
