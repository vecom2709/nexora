"use client";

import { RouteErrorI18n } from "@/components/admin/ops/system/route-error-i18n";

export default function UsersError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteErrorI18n error={error} retry={retry} />;
}
