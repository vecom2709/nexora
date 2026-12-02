import type { Metadata } from "next";
import { LegalPage, legalMetadata, type LegalPageParams } from "@/components/shop/legal/legal-page";

type Props = { params: LegalPageParams };

// Der Text entsteht aus den aktuellen Einstellungen; er wird nie statisch zwischengespeichert.
export const dynamic = "force-dynamic";

export function generateMetadata({ params }: Props): Promise<Metadata> {
  return legalMetadata("terms", params);
}

/** Allgemeine Geschaeftsbedingungen. */
export default function TermsPage({ params }: Props) {
  return <LegalPage id="terms" params={params} />;
}
