import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { ActionButton } from "@/components/admin/commerce/action-button";
import { DiscountForm } from "@/components/admin/commerce/discount-form";
import { Panel } from "@/components/admin/commerce/list-parts";
import { formatDateTime, toDateTimeLocalValue } from "@/components/admin/commerce/lib/dates";
import { bpToPercentInput, centsToInput } from "@/components/admin/commerce/lib/forms";
import { requirePermissionPage } from "@/components/admin/commerce/lib/guard";
import { DISCOUNT_STATE_META, discountState } from "@/components/admin/commerce/lib/shipping";
import { Badge } from "@/components/ui/badge";
import { DataList } from "@/components/ui/data-display";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { listDiscountCodes } from "@/server/checkout";
import { deleteDiscountAction, saveDiscountAction } from "../actions";
import { can } from "@/lib/permissions";

export const metadata: Metadata = { title: "Rabattcode" };

export default async function AdminDiscountEditPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePermissionPage("marketing.read");
  const canWrite = can(user.role, "marketing.write");
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const code = (await listDiscountCodes()).find((row) => row.id === id);
  if (!code) notFound();
  const state = DISCOUNT_STATE_META[discountState(code, new Date())];

  return (
    <>
      <AdminPageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            <span className="font-mono">{code.code}</span>
            <Badge tone={state.tone} dot>
              {state.label}
            </Badge>
          </span>
        }
        description={`Angelegt am ${formatDateTime(code.createdAt)}`}
        breadcrumbs={[{ label: "Rabatte", href: ADMIN_ROUTES.discounts }, { label: code.code }]}
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Panel title="Rabattcode" className="lg:col-span-2">
          <fieldset disabled={!canWrite} className="min-w-0">
            {canWrite ? null : <p className="mb-4 text-sm text-muted-foreground">Nur lesend: Änderungen erfordern die Berechtigung marketing.write.</p>}
            <DiscountForm
              action={saveDiscountAction}
              cancelHref={ADMIN_ROUTES.discounts}
              values={{
                id: code.id,
                code: code.code,
                type: code.type,
                value: code.type === "percent" ? bpToPercentInput(code.value) : centsToInput(code.value),
                minOrder: code.minOrderCents > 0 ? centsToInput(code.minOrderCents) : "",
                startsAt: toDateTimeLocalValue(code.startsAt),
                endsAt: toDateTimeLocalValue(code.endsAt),
                maxUses: code.maxUses === null ? "" : String(code.maxUses),
                active: code.active,
              }}
            />
          </fieldset>
        </Panel>

        <div className="flex flex-col gap-6">
          <Panel title="Nutzung" description="Gezählt werden bezahlte Bestellungen mit diesem Code.">
            <DataList
              items={[
                { label: "Eingelöst", value: code.usedCount.toLocaleString("de-DE") },
                { label: "Maximal", value: code.maxUses === null ? "unbegrenzt" : code.maxUses.toLocaleString("de-DE") },
                ...(code.maxUses !== null
                  ? [{ label: "Verbleibend", value: Math.max(code.maxUses - code.usedCount, 0).toLocaleString("de-DE") }]
                  : []),
              ]}
            />
          </Panel>

          <Panel title="Rabattcode löschen" description="Bestellungen behalten den Code als Text. Zum vorübergehenden Sperren genügt es, den Code zu deaktivieren.">
            {canWrite ? (
              <ActionButton
                action={deleteDiscountAction}
                fields={{ id: code.id }}
                variant="danger"
                confirm={{
                  title: `Rabattcode „${code.code}“ löschen?`,
                  description: "Der Code wird endgültig gelöscht und kann nicht mehr eingelöst werden. Das lässt sich nicht rückgängig machen.",
                  confirmLabel: "Endgültig löschen",
                }}
              >
                Rabattcode löschen
              </ActionButton>
            ) : (
              <p className="text-sm text-muted-foreground">Für das Löschen fehlt die Berechtigung (marketing.write).</p>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
