"use client";

import { ControlRouteError } from "@/components/admin/control/route-error";

export default function StatisticsError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ControlRouteError error={error} retry={retry} />;
}
