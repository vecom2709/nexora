import "server-only";
import type { ReactNode } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArrowUp, ChevronDown, Hash } from "lucide-react";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Container } from "@/components/ui/layout";
import { Breadcrumbs } from "@/components/ui/navigation";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { formatMoney } from "@/lib/money";
import { CART_COOKIE, COMPARE_STORAGE_KEY, SHOP_ROUTES, THEME_COOKIE, WISHLIST_COOKIE } from "@/lib/ui/routes";
import { sessionCookieName } from "@/server/auth";
import { listShippingRates } from "@/server/checkout";
import { getSettings } from "@/server/settings";
import { LEGAL_DOC_IDS, type LegalDocId } from "./completeness";
import { buildLegalDocument, type LegalBlock, type LegalDocument, type LegalWidget } from "./documents";
import { buildLegalFacts, LEGAL_TEXT_DATE, type LegalFacts } from "./facts";
import { formatLegalDate } from "./format";
import { PrintButton } from "./print-button";
import {
  AddresseeBlock,
  CompanyBlock,
  ContactBlock,
  CookieTable,
  CountryList,
  ExtraImprint,
  RateTable,
  WithdrawalForm,
  type CookieNames,
  type LegalText,
} from "./widgets";

export type LegalPageParams = Promise<{ locale: string }>;

type RichValues = Record<string, string | number | ((chunks: ReactNode) => ReactNode)>;
/** Der Uebersetzer wird hier mit berechneten Schluesseln benutzt (Aufbau aus documents.ts). */
type LegalTranslator = LegalText & { rich: (key: string, values?: RichValues) => ReactNode };

const inlineLink = "rounded-xs text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover print:text-foreground print:no-underline";

async function legalTranslator(locale: (typeof routing.locales)[number]): Promise<LegalTranslator> {
  return (await getTranslations({ locale, namespace: "legal" })) as unknown as LegalTranslator;
}

/** Titel und Beschreibung einer Rechtsseite (hreflang setzt das Sprach-Layout). */
export async function legalMetadata(id: LegalDocId, params: LegalPageParams): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await legalTranslator(locale);
  return { title: t(`${id}.title`), description: t(`${id}.description`) };
}

/** Cookie-Namen aus den Stellen, die sie setzen; "NEXT_LOCALE" ist der Standardname von next-intl. */
function cookieNames(): CookieNames {
  return {
    cart: CART_COOKIE,
    session: sessionCookieName(),
    wishlist: WISHLIST_COOKIE,
    locale: "NEXT_LOCALE",
    theme: THEME_COOKIE,
    notice: "cookie-notice-dismissed",
    compare: COMPARE_STORAGE_KEY,
  };
}

function renderWidget(widget: LegalWidget, facts: LegalFacts, text: LegalText, locale: string): ReactNode {
  const props = { facts, text, locale };
  switch (widget) {
    case "company":
      return <CompanyBlock {...props} />;
    case "contact":
      return <ContactBlock {...props} />;
    case "addressee":
      return <AddresseeBlock {...props} />;
    case "extraImprint":
      return <ExtraImprint facts={facts} />;
    case "withdrawalForm":
      return <WithdrawalForm {...props} />;
    case "cookieTable":
      return <CookieTable text={text} names={cookieNames()} />;
    case "countries":
      return <CountryList {...props} />;
    case "rates":
      return <RateTable {...props} />;
  }
}

function Block({ block, rich, facts, text, locale }: { block: LegalBlock; rich: (key: string) => ReactNode; facts: LegalFacts; text: LegalText; locale: string }) {
  switch (block.kind) {
    case "p":
      return <p>{rich(block.key)}</p>;
    case "note":
      return <p className="rounded-r-lg border-l-4 border-accent bg-accent-soft px-5 py-4 font-medium text-foreground print:bg-transparent">{rich(block.key)}</p>;
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List className={block.ordered ? "flex list-decimal flex-col gap-2 pl-6 marker:text-subtle" : "flex list-disc flex-col gap-2 pl-6 marker:text-subtle"}>
          {block.keys.map((key) => (
            <li key={key} className="pl-1">
              {rich(key)}
            </li>
          ))}
        </List>
      );
    }
    case "widget":
      return <div>{renderWidget(block.widget, facts, text, locale)}</div>;
  }
}

function TableOfContents({ document, text }: { document: LegalDocument; text: LegalText }) {
  return (
    <nav aria-labelledby="legal-toc-title" data-print-hidden className="lg:sticky lg:top-28 lg:max-h-[calc(100dvh-9rem)] lg:overflow-y-auto">
      <details open className="group rounded-xl border border-border bg-surface lg:border-0 lg:bg-transparent">
        <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl px-4 py-2 marker:content-none lg:cursor-default lg:px-0 [&::-webkit-details-marker]:hidden">
          <h2 id="legal-toc-title" className="text-xs font-semibold tracking-eyebrow text-foreground uppercase">
            {text("ui.toc")}
          </h2>
          <ChevronDown aria-hidden="true" className="size-4 text-muted-foreground transition-transform duration-150 group-open:rotate-180 lg:hidden" />
        </summary>
        <ol className="flex flex-col gap-0.5 border-t border-border px-2 py-2 lg:border-t-0 lg:border-l lg:px-0 lg:py-0">
          {document.sections.map((section, index) => (
            <li key={section.id}>
              <a
                href={`#${section.id}`}
                className="flex gap-2 rounded-md px-2 py-2 text-sm text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground lg:-ml-px lg:rounded-none lg:border-l lg:border-transparent lg:py-1.5 lg:pl-4 lg:hover:border-accent lg:hover:bg-transparent"
              >
                <span aria-hidden="true" className="w-5 shrink-0 text-subtle tabular-nums">
                  {index + 1}.
                </span>
                <span>{text(section.titleKey)}</span>
              </a>
            </li>
          ))}
        </ol>
      </details>
    </nav>
  );
}

const DOC_ROUTES: Record<LegalDocId, string> = SHOP_ROUTES.legal;

/** Eine der fuenf Rechtsseiten: Kopf mit Stand, Inhaltsverzeichnis, nummerierte Abschnitte mit Ankern, Druckansicht. */
export async function LegalPage({ id, params }: { id: LegalDocId; params: LegalPageParams }) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const [t, common, settings, rates] = await Promise.all([
    legalTranslator(locale),
    getTranslations({ locale, namespace: "common" }),
    getSettings(),
    listShippingRates(),
  ]);

  const facts = buildLegalFacts(settings, rates);
  const document = buildLegalDocument(id, facts);

  const link = (href: string) =>
    function LegalInlineLink(chunks: ReactNode): ReactNode {
      return (
        <Link href={href} className={inlineLink}>
          {chunks}
        </Link>
      );
    };
  const values: RichValues = {
    shop: facts.shopName || facts.company.legalName,
    days: facts.withdrawalDays,
    timeoutMinutes: facts.unpaidOrderTimeoutMinutes,
    ossThreshold: formatMoney(facts.ossThresholdCents, locale),
    imprint: link(SHOP_ROUTES.legal.imprint),
    terms: link(SHOP_ROUTES.legal.terms),
    withdrawal: link(SHOP_ROUTES.legal.withdrawal),
    shipping: link(SHOP_ROUTES.legal.shippingPayment),
    account: link(SHOP_ROUTES.account),
  };
  const text: LegalText = (key, extra) => t(key, extra);
  const rich = (key: string) => t.rich(key, values);

  const title = text(document.titleKey);
  const others = LEGAL_DOC_IDS.filter((other) => other !== id);

  return (
    <Container className="py-section print:py-0">
      <Breadcrumbs
        className="mb-8"
        label={common("a11y.breadcrumb")}
        linkComponent={Link}
        items={[{ label: text("ui.home"), href: SHOP_ROUTES.home }, { label: title }]}
      />

      <header className="flex flex-col gap-6 border-b border-border pb-10 print:pb-6">
        <div className="flex max-w-prose-wide flex-col gap-3">
          <p className="text-xs font-semibold tracking-eyebrow text-accent uppercase">{text("ui.eyebrow")}</p>
          <h1 id="top" className="font-display text-4xl font-medium tracking-display text-foreground sm:text-5xl">
            {title}
          </h1>
          <p className="text-base text-muted-foreground sm:text-lg">{text(document.descriptionKey)}</p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm text-muted-foreground">
            <time dateTime={LEGAL_TEXT_DATE}>{text("ui.updated", { date: formatLegalDate(LEGAL_TEXT_DATE, locale) })}</time>
          </p>
          <PrintButton label={text("ui.print")} />
        </div>
      </header>

      <div className="mt-10 grid gap-x-16 gap-y-10 lg:grid-cols-[15rem_minmax(0,1fr)] print:mt-6 print:block">
        <TableOfContents document={document} text={text} />

        <article className="flex max-w-prose-wide min-w-0 flex-col gap-12 text-base leading-relaxed text-foreground print:max-w-none print:gap-8">
          {document.introKey ? <p className="text-lg leading-relaxed text-muted-foreground print:text-foreground">{rich(document.introKey)}</p> : null}

          {document.sections.map((section, index) => {
            const sectionTitle = text(section.titleKey);
            return (
              <section key={section.id} id={section.id} aria-labelledby={`${section.id}-title`} className="flex scroll-mt-28 flex-col gap-4">
                <h2
                  id={`${section.id}-title`}
                  className="group flex items-baseline gap-3 font-display text-2xl font-medium tracking-display text-foreground print:break-after-avoid"
                >
                  <span aria-hidden="true" className="text-lg text-subtle tabular-nums">
                    {index + 1}.
                  </span>
                  <span>{sectionTitle}</span>
                  <a
                    href={`#${section.id}`}
                    data-print-hidden
                    aria-label={text("ui.sectionLink", { title: sectionTitle })}
                    className="rounded-xs text-subtle opacity-0 transition-opacity duration-150 group-hover:opacity-100 hover:text-accent focus-visible:opacity-100"
                  >
                    <Hash aria-hidden="true" className="size-4" />
                  </a>
                </h2>
                {section.blocks.map((block, blockIndex) => (
                  <Block key={blockIndex} block={block} rich={rich} facts={facts} text={text} locale={locale} />
                ))}
              </section>
            );
          })}

          <footer data-print-hidden className="flex flex-col gap-6 border-t border-border pt-8">
            <a href="#top" className="inline-flex min-h-11 items-center gap-2 self-start rounded-xs text-sm text-muted-foreground hover:text-foreground">
              <ArrowUp aria-hidden="true" className="size-4" />
              {text("ui.toTop")}
            </a>
            <nav aria-labelledby="legal-more-title" className="flex flex-col gap-3">
              <h2 id="legal-more-title" className="text-xs font-semibold tracking-eyebrow text-foreground uppercase">
                {text("ui.more")}
              </h2>
              <ul className="flex flex-wrap gap-2">
                {others.map((other) => (
                  <li key={other}>
                    <Link
                      href={DOC_ROUTES[other]}
                      className="inline-flex min-h-11 items-center rounded-full border border-border-strong px-4 text-sm text-foreground transition-colors duration-150 hover:bg-muted"
                    >
                      {text(`${other}.title`)}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          </footer>
        </article>
      </div>
    </Container>
  );
}
