import type { ReactNode } from "react";
import { Globe, ShieldCheck } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { BrandLogo } from "@/components/brand/logo";
import { taxHint, type TaxHint } from "@/components/shop/catalog/listing";
import { Container } from "@/components/ui/layout";
import { Link } from "@/i18n/navigation";
import { countryName } from "@/lib/countries";
import { ADMIN_ROUTES, SHOP_ROUTES } from "@/lib/ui/routes";
import { LocaleSwitcher } from "./locale-switcher";

/** Firmenangaben aus den Einstellungen (settings.company); leere Felder werden nicht angezeigt. */
export type FooterCompany = {
  legalName: string;
  vatNumber: string;
  codiceFiscale: string;
  address: {
    line1: string;
    postalCode: string;
    city: string;
    province: string;
    country: string;
  };
  email: string;
  pec: string;
  phone: string;
  reaNumber: string;
};

export type FooterProps = {
  shopName: string;
  company: FooterCompany;
  /** Kontaktadresse fuer Kunden (settings.shop.supportEmail); faellt auf company.email zurueck. */
  supportEmail: string;
  categories: { slug: string; name: string }[];
  /** settings.tax (Regime und Preisangabe) - bestimmt den Preishinweis, siehe footerPriceNoteKey(). */
  tax: FooterTaxSettings;
  /** Jahr fuer den Copyright-Vermerk (vom Layout uebergeben, damit Server und Client uebereinstimmen). */
  year: number;
};

export type FooterTaxSettings = {
  regime: "forfettario" | "ordinario";
  pricesIncludeVat: boolean;
};

export type FooterPriceNoteKey =
  "pricesInclVat" | "pricesNet" | "pricesFinal" | "pricesAtCheckout";

const PRICE_NOTE_KEYS: Readonly<Record<TaxHint, FooterPriceNoteKey>> = {
  inclVat: "pricesInclVat",
  exclVat: "pricesNet",
  finalPrice: "pricesFinal",
  atCheckout: "pricesAtCheckout",
};

/**
 * Schluessel des Preishinweises in der Fusszeile (Namensraum "footer"). Folgt derselben Logik wie der
 * Hinweis auf der Produktseite (taxHint): Im regime forfettario wird keine Umsatzsteuer ausgewiesen,
 * dort darf weder "inkl. MwSt." noch "zuzueglich Umsatzsteuer" stehen.
 */
export function footerPriceNoteKey(tax: FooterTaxSettings): FooterPriceNoteKey {
  return PRICE_NOTE_KEYS[taxHint(tax)];
}

/**
 * Service-Links der Fusszeile (Schluessel im Namensraum "footer"). Kundenservice und Retoureninfo sind auch
 * ohne Konto erreichbar; die Newsletter-Seite meldet nur mit Double-Opt-in an.
 */
export const FOOTER_SERVICE_LINKS = [
  { key: "account", href: SHOP_ROUTES.account },
  { key: "cart", href: SHOP_ROUTES.cart },
  { key: "support", href: "/support" },
  { key: "returnsInfo", href: SHOP_ROUTES.returnsInfo },
  { key: "newsletter", href: "/newsletter" },
] as const;

const footerLink =
  "rounded-xs text-sm text-muted-foreground underline-offset-4 transition-colors duration-150 hover:text-foreground hover:underline";

function Column({
  heading,
  children,
}: {
  heading: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-xs font-semibold tracking-eyebrow text-foreground uppercase">
        {heading}
      </h2>
      {children}
    </div>
  );
}

/** Fussbereich: Sortiment, Rechtslinks, Service und die gesetzlich geforderten Anbieterangaben. */
export function Footer({
  shopName,
  company,
  supportEmail,
  categories,
  tax,
  year,
}: FooterProps) {
  const t = useTranslations("footer");
  const locale = useLocale();
  const contactEmail = supportEmail || company.email;
  const displayName = company.legalName || shopName;
  const { address } = company;
  const cityLine = [
    address.postalCode,
    address.city,
    address.province ? `(${address.province})` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const hasAddress = Boolean(address.line1 || cityLine);

  const legalLinks = [
    { href: SHOP_ROUTES.legal.imprint, label: t("imprint") },
    { href: SHOP_ROUTES.legal.terms, label: t("terms") },
    { href: SHOP_ROUTES.legal.withdrawal, label: t("withdrawal") },
    { href: SHOP_ROUTES.legal.privacy, label: t("privacy") },
    { href: SHOP_ROUTES.legal.shippingPayment, label: t("shippingPayment") },
  ];

  return (
    <footer
      data-print-hidden
      aria-label={t("label")}
      className="brand-stage mt-section border-t border-border"
    >
      <Container className="pt-14">
        <BrandLogo name={shopName} size="md" variant="full" />
      </Container>
      <Container className="grid gap-x-10 gap-y-12 pt-10 pb-14 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <Column heading={t("companyHeading")}>
          <address className="flex flex-col gap-1 text-sm text-muted-foreground not-italic">
            <span className="font-display text-lg font-medium tracking-display text-foreground">
              {displayName}
            </span>
            {hasAddress ? (
              <>
                {address.line1 ? <span>{address.line1}</span> : null}
                {cityLine ? <span>{cityLine}</span> : null}
                <span>{countryName(address.country, locale)}</span>
              </>
            ) : null}
            {company.vatNumber ? (
              <span className="mt-2">
                {t("vatNumber")}: IT{company.vatNumber}
              </span>
            ) : null}
            {company.reaNumber ? (
              <span>
                {t("rea")}: {company.reaNumber}
              </span>
            ) : null}
            {company.pec ? (
              <span>
                {t("pec")}:{" "}
                <a href={`mailto:${company.pec}`} className={footerLink}>
                  {company.pec}
                </a>
              </span>
            ) : null}
          </address>
        </Column>

        {categories.length > 0 ? (
          <Column heading={t("shopHeading")}>
            <ul className="flex flex-col gap-2.5">
              {categories.map((category) => (
                <li key={category.slug}>
                  <Link
                    href={SHOP_ROUTES.category(category.slug)}
                    className={footerLink}
                  >
                    {category.name}
                  </Link>
                </li>
              ))}
            </ul>
          </Column>
        ) : null}

        <Column heading={t("legalHeading")}>
          <ul className="flex flex-col gap-2.5">
            {legalLinks.map((link) => (
              <li key={link.href}>
                <Link href={link.href} className={footerLink}>
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </Column>

        <Column heading={t("serviceHeading")}>
          <ul className="flex flex-col gap-2.5">
            {FOOTER_SERVICE_LINKS.map((link) => (
              <li key={link.key}>
                <Link href={link.href} className={footerLink}>
                  {t(link.key)}
                </Link>
              </li>
            ))}
            <li>
              {/* Verwaltung ist nicht sprachabhaengig: normaler Link statt des i18n-Links; ohne Anmeldung fuehrt er zur Anmeldeseite. */}
              <a href={ADMIN_ROUTES.dashboard} className={footerLink} rel="nofollow">
                {t("admin")}
              </a>
            </li>
            {contactEmail ? (
              <li className="text-sm text-muted-foreground">
                {t("email")}:{" "}
                <a href={`mailto:${contactEmail}`} className={footerLink}>
                  {contactEmail}
                </a>
              </li>
            ) : null}
            {company.phone ? (
              <li className="text-sm text-muted-foreground">
                {t("phone")}:{" "}
                <a
                  href={`tel:${company.phone.replace(/[^\d+]/g, "")}`}
                  className={footerLink}
                >
                  {company.phone}
                </a>
              </li>
            ) : null}
          </ul>
        </Column>
      </Container>

      <div className="border-t border-border">
        <Container className="flex flex-col gap-5 py-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-col gap-1.5 text-sm text-muted-foreground">
            <p>{t("rights", { year, name: displayName })}</p>
            <p>{t(footerPriceNoteKey(tax))}</p>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-2">
              <ShieldCheck aria-hidden="true" className="size-4 text-accent" />
              {t("securePayment")}
            </span>
            <span className="inline-flex items-center gap-2">
              <Globe aria-hidden="true" className="size-4 text-accent" />
              {t("euDelivery")}
            </span>
            <LocaleSwitcher side="top" />
          </div>
        </Container>
      </div>
    </footer>
  );
}
