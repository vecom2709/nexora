"use client";

import { RouteError } from "@/components/admin/ops/route-error";

export default function AutomationError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError error={error} retry={retry} area="Die Automatisierung" />;
}
