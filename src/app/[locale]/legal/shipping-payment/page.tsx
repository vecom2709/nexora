import type { Metadata } from "next";
import { LegalPage, legalMetadata, type LegalPageParams } from "@/components/shop/legal/legal-page";

type Props = { params: LegalPageParams };

// Der Text entsteht aus den aktuellen Einstellungen und Versandtarifen; er wird nie statisch zwischengespeichert.
export const dynamic = "force-dynamic";

export function generateMetadata({ params }: Props): Promise<Metadata> {
  return legalMetadata("shippingPayment", params);
}

/** Versand und Zahlung. */
export default function ShippingPaymentPage({ params }: Props) {
  return <LegalPage id="shippingPayment" params={params} />;
}
