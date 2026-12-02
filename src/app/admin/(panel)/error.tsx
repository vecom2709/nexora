"use client";

import { ControlRouteError } from "@/components/admin/control/route-error";

/**
 * Fehlergrenze der Verwaltung: Navigation bleibt stehen, der Inhalt bietet einen erneuten Versuch.
 * Fehlende Berechtigung wird (auch im Produktions-Build, ueber den digest) als solche gemeldet.
 */
export default function AdminPanelError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ControlRouteError error={error} retry={retry} />;
}
