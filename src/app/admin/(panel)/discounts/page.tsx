import type { Metadata } from "next";
import Link from "next/link";
import { Plus, TicketPercent } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { formatDateTime } from "@/components/admin/commerce/lib/dates";
import { firstParam, formatBp } from "@/components/admin/commerce/lib/forms";
import { requirePermissionPage } from "@/components/admin/commerce/lib/guard";
import { DISCOUNT_STATE_META, discountState } from "@/components/admin/commerce/lib/shipping";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/layout";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatMoney } from "@/lib/money";
import { can } from "@/lib/permissions";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { listDiscountCodes } from "@/server/checkout";

export const metadata: Metadata = { title: "Rabatte" };

const money = (cents: number) => formatMoney(cents, "de");

export default async function AdminDiscountsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePermissionPage("marketing.read");
  const canWrite = can(user.role, "marketing.write");
  const params = await searchParams;
  const codes = await listDiscountCodes();
  const now = new Date();
  const newButton = !canWrite ? undefined : (
    <Link href={`${ADMIN_ROUTES.discounts}/new`} className={buttonVariants({ variant: "primary" })}>
      <Plus aria-hidden="true" className="size-4" />
      Neuer Rabattcode
    </Link>
  );

  return (
    <>
      <AdminPageHeader
        title="Rabatte"
        description="Rabattcodes, die Kundinnen und Kunden im Warenkorb einlösen können."
        actions={codes.length > 0 ? newButton : undefined}
      />

      <div className="flex flex-col gap-4">
        {firstParam(params.created) === "1" ? (
          <Alert tone="success" live>
            Der Rabattcode wurde angelegt.
          </Alert>
        ) : null}
        {firstParam(params.deleted) === "1" ? (
          <Alert tone="success" live>
            Der Rabattcode wurde gelöscht.
          </Alert>
        ) : null}

        {codes.length === 0 ? (
          <EmptyState
            icon={<TicketPercent />}
            title="Noch keine Rabattcodes"
            description="Mit einem Rabattcode gewähren Sie einen prozentualen oder festen Nachlass auf den Warenwert."
            action={newButton}
          />
        ) : (
          <Table label="Rabattcodes">
            <TableHeader>
              <TableRow>
                <TableHead>Code</TableHead>
                <TableHead>Nachlass</TableHead>
                <TableHead align="right">Mindestbestellwert</TableHead>
                <TableHead>Zeitraum</TableHead>
                <TableHead align="right">Nutzungen</TableHead>
                <TableHead>Zustand</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {codes.map((code) => {
                const state = DISCOUNT_STATE_META[discountState(code, now)];
                return (
                  <TableRow key={code.id}>
                    <TableCell>
                      <Link
                        href={`${ADMIN_ROUTES.discounts}/${code.id}`}
                        className="rounded-xs font-mono text-[0.8125rem] font-medium text-accent underline-offset-4 hover:underline"
                      >
                        {code.code}
                      </Link>
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{code.type === "percent" ? formatBp(code.value) : money(code.value)}</TableCell>
                    <TableCell align="right" className="whitespace-nowrap tabular-nums">
                      {code.minOrderCents > 0 ? money(code.minOrderCents) : "–"}
                    </TableCell>
                    <TableCell>
                      {code.startsAt === null && code.endsAt === null ? (
                        <span className="text-muted-foreground">unbefristet</span>
                      ) : (
                        <span className="flex flex-col whitespace-nowrap">
                          <span>{code.startsAt ? `ab ${formatDateTime(code.startsAt)}` : "ab sofort"}</span>
                          <span>{code.endsAt ? `bis ${formatDateTime(code.endsAt)}` : "ohne Ende"}</span>
                        </span>
                      )}
                    </TableCell>
                    <TableCell align="right" className="whitespace-nowrap tabular-nums">
                      {code.usedCount.toLocaleString("de-DE")}
                      {code.maxUses === null ? <span className="text-muted-foreground"> / unbegrenzt</span> : ` / ${code.maxUses.toLocaleString("de-DE")}`}
                    </TableCell>
                    <TableCell>
                      <Badge tone={state.tone} dot>
                        {state.label}
                      </Badge>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </div>
    </>
  );
}
