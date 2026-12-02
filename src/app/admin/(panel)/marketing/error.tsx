"use client";

import { MarketingRouteError } from "@/components/admin/marketing/route-error";

export default function MarketingError({ error, retry }: { error: unknown; retry: () => void }) {
  return <MarketingRouteError error={error} retry={retry} />;
}
