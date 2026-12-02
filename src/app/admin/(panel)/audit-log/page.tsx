import type { Metadata } from "next";
import Link from "next/link";
import { ScrollText } from "lucide-react";
import { formatDateTime } from "@/components/admin/ops/format";
import { AUDIT_ENTITY_LABELS, auditEntityLabel } from "@/components/admin/ops/labels";
import { pagePermissionOrNull } from "@/components/admin/ops/page-guard";
import { CodeText, FilterBar, ResultCount } from "@/components/admin/ops/page-parts";
import { auditDataOf, formatAuditData } from "@/components/admin/ops/log-display";
import { buildHref, dateParam, pageParam, param, type RawSearchParams } from "@/components/admin/ops/search-params";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import {
  Alert,
  EmptyState,
  Field,
  Input,
  Pagination,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  buttonVariants,
} from "@/components/ui";
import { pageCountOf } from "@/lib/ui/pagination";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { listAuditLog } from "@/server/auth";

export const metadata: Metadata = { title: "Audit-Log" };
export const dynamic = "force-dynamic";

const BASE = ADMIN_ROUTES.auditLog;
const PAGE_SIZE = 50;
const ENTITY_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/;

/** Verwaltungsseite zu einem Objekt des Audit-Logs, soweit es dafuer eine Detailseite gibt. */
function entityHref(entity: string | null, entityId: string | null): string | null {
  if (!entity || !entityId || !/^[0-9a-f-]{36}$/i.test(entityId)) return null;
  switch (entity) {
    case "order":
      return `${ADMIN_ROUTES.orders}/${entityId}`;
    case "product":
      return `${ADMIN_ROUTES.products}/${entityId}`;
    case "supplier":
      return `${ADMIN_ROUTES.suppliers}/${entityId}`;
    case "purchase_order":
      return `${ADMIN_ROUTES.purchaseOrders}/${entityId}`;
    case "invoice":
      return `${ADMIN_ROUTES.invoices}/${entityId}`;
    default:
      return null;
  }
}

export default async function AuditLogPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  const admin = await pagePermissionOrNull("audit.read");
  if (!admin) {
    return (
      <>
        <AdminPageHeader title="Audit-Log" />
        <Alert tone="warning" title="Keine Berechtigung">
          Das Audit-Log enthält E-Mail-Adressen und IP-Adressen aller Benutzer der Verwaltung und ist deshalb Konten mit der Berechtigung „Protokoll ansehen“ (Eigentümer, Administrator) vorbehalten.
        </Alert>
      </>
    );
  }

  const params = await searchParams;
  const action = param(params, "action")?.slice(0, 100);
  const actorEmail = param(params, "actor")?.slice(0, 254);
  const rawEntity = param(params, "entity");
  const entity = rawEntity && ENTITY_PATTERN.test(rawEntity) ? rawEntity : undefined;
  const entityId = param(params, "entityId")?.slice(0, 200);
  const fromText = param(params, "from");
  const toText = param(params, "to");
  const from = dateParam(params, "from", "start");
  const to = dateParam(params, "to", "end");
  const page = pageParam(params);
  const invalidPeriod = from !== undefined && to !== undefined && from.getTime() > to.getTime();

  const filterQuery = { action, actor: actorEmail, entity, entityId, from: from ? fromText : undefined, to: to ? toText : undefined };
  const hasFilter = Object.values(filterQuery).some((value) => value !== undefined);
  // listAuditLog prueft die Berechtigung nicht selbst - das ist oben mit pagePermissionOrNull("audit.read") geschehen.
  const log = invalidPeriod
    ? { items: [], total: 0 }
    : await listAuditLog({ action, actorEmail, entity, entityId, from, to }, { page, pageSize: PAGE_SIZE });

  // Der aktuell gefilterte Wert bleibt waehlbar, auch wenn er nicht in der Liste der bekannten Objektarten steht.
  const entityOptions = Object.entries(AUDIT_ENTITY_LABELS).map(([value, label]) => ({ value, label }));
  if (entity && !(entity in AUDIT_ENTITY_LABELS)) entityOptions.push({ value: entity, label: entity });

  return (
    <>
      <AdminPageHeader
        title="Audit-Log"
        description="Protokoll der sicherheits- und geschäftsrelevanten Aktionen: wer hat wann was geändert. Die Ansicht ist nur lesbar; Zeiträume beziehen sich auf Kalendertage am Unternehmenssitz (Europe/Rome), das Enddatum ist eingeschlossen."
      />

      <FilterBar action={BASE} resetHref={BASE} active={hasFilter} label="Audit-Log filtern">
        <Field label="Aktion" hint="Genaue Aktion, z. B. supplier.updated – oder der Anfang mit Stern: supplier.*">
          <Input name="action" defaultValue={action ?? ""} maxLength={100} autoComplete="off" spellCheck={false} />
        </Field>
        <Field label="Benutzer" hint="E-Mail-Adresse">
          <Input name="actor" defaultValue={actorEmail ?? ""} maxLength={254} autoComplete="off" spellCheck={false} />
        </Field>
        <Field label="Objekt">
          <Select name="entity" defaultValue={entity ?? ""} placeholder="Alle Objekte" options={entityOptions} />
        </Field>
        <Field label="Objekt-ID" hint="Kennung des Objekts, z. B. aus einer Zeile unten">
          <Input name="entityId" defaultValue={entityId ?? ""} maxLength={200} autoComplete="off" spellCheck={false} />
        </Field>
        <div className="grid grid-cols-2 gap-3 sm:col-span-2 lg:col-span-2">
          <Field label="Von" error={invalidPeriod ? "Liegt nach dem Enddatum." : undefined}>
            <Input type="date" name="from" defaultValue={from ? fromText : ""} />
          </Field>
          <Field label="Bis">
            <Input type="date" name="to" defaultValue={to ? toText : ""} />
          </Field>
        </div>
      </FilterBar>

      <ResultCount total={log.total} noun="Eintrag" nounPlural="Einträge" />

      {log.items.length === 0 ? (
        <EmptyState
          icon={<ScrollText />}
          title={hasFilter ? "Kein Eintrag entspricht dem Filter" : "Noch keine Einträge"}
          description={hasFilter ? "Ändern Sie den Filter oder setzen Sie ihn zurück." : "Anmeldungen und Änderungen in der Verwaltung erscheinen hier, sobald sie stattfinden."}
          action={
            hasFilter ? (
              <Link href={BASE} className={buttonVariants({ variant: "outline", size: "sm" })}>
                Filter zurücksetzen
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          <Table label="Audit-Log">
            <TableHeader>
              <TableRow>
                <TableHead>Zeitpunkt</TableHead>
                <TableHead>Aktion</TableHead>
                <TableHead>Benutzer</TableHead>
                <TableHead>Objekt</TableHead>
                <TableHead>IP-Adresse</TableHead>
                <TableHead>Einzelheiten</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {log.items.map((entry) => {
                const href = entityHref(entry.entity, entry.entityId);
                const data = auditDataOf(entry.data);
                return (
                  <TableRow key={entry.id}>
                    <TableCell className="whitespace-nowrap">{formatDateTime(entry.createdAt)}</TableCell>
                    <TableCell>
                      <Link href={buildHref(BASE, { action: entry.action })} className="font-mono text-xs text-foreground underline-offset-4 hover:underline" title="Nach dieser Aktion filtern">
                        {entry.action}
                      </Link>
                    </TableCell>
                    <TableCell className="max-w-64 break-all">
                      {entry.actorEmail ? (
                        <Link href={buildHref(BASE, { actor: entry.actorEmail })} className="underline-offset-4 hover:underline" title="Nach diesem Benutzer filtern">
                          {entry.actorEmail}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">System</span>
                      )}
                    </TableCell>
                    <TableCell className="max-w-64">
                      {entry.entity ? (
                        <>
                          {auditEntityLabel(entry.entity)}
                          {entry.entityId ? (
                            <div className="font-mono text-xs break-all text-muted-foreground">
                              {href ? (
                                <Link href={href} className="underline underline-offset-4">
                                  {entry.entityId}
                                </Link>
                              ) : (
                                <Link href={buildHref(BASE, { entity: entry.entity, entityId: entry.entityId })} className="underline-offset-4 hover:underline" title="Alle Einträge zu diesem Objekt">
                                  {entry.entityId}
                                </Link>
                              )}
                            </div>
                          ) : null}
                        </>
                      ) : (
                        <span className="text-muted-foreground">–</span>
                      )}
                    </TableCell>
                    <TableCell className="font-mono text-xs whitespace-nowrap">{entry.ip ?? "–"}</TableCell>
                    <TableCell className="max-w-md min-w-48">
                      {data ? (
                        <details>
                          <summary className="cursor-pointer text-sm font-medium text-foreground">
                            {Object.keys(data).length} {Object.keys(data).length === 1 ? "Angabe" : "Angaben"}
                          </summary>
                          <pre tabIndex={0} aria-label="Einzelheiten des Eintrags" className="mt-2 max-h-72 overflow-auto rounded-md bg-muted p-3">
                            <CodeText>{formatAuditData(data)}</CodeText>
                          </pre>
                        </details>
                      ) : (
                        <span className="text-muted-foreground">–</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <Pagination page={page} pageCount={pageCountOf(log.total, PAGE_SIZE)} hrefFor={(p) => buildHref(BASE, { ...filterQuery, page: p })} className="mt-6" />
        </>
      )}
    </>
  );
}
