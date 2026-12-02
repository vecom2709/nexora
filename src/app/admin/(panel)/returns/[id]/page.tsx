import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminReturnActions } from "@/components/admin/service/forms";
import { ADMIN_RETURN_TONES, adminDateTime, adminMoney, ToneBadge } from "@/components/admin/service/parts";
import { SERVICE_ADMIN_ROUTES } from "@/components/admin/service/routes";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Alert } from "@/components/ui/alert";
import { Card, CardContent } from "@/components/ui/card";
import { DataList } from "@/components/ui/data-display";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { can } from "@/lib/permissions";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { requirePermissionOrRedirect } from "@/server/auth";
import { adminGetReturnRequest, isReturnReason } from "@/server/service";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("service");
  return { title: t("returns.detail.metaTitle") };
}

type PageProps = { params: Promise<{ id: string }> };

/** Retourendetail: Positionen, Verlauf, Erstattungsberechnung und Bearbeitungsschritte. */
export default async function AdminReturnDetailPage({ params }: PageProps) {
  const user = await requirePermissionOrRedirect("service.read", { loginPath: ADMIN_ROUTES.login });
  const { id } = await params;
  const request = await adminGetReturnRequest(id);
  if (!request) notFound();
  const [t, common, locale] = await Promise.all([getAdminTranslations("service"), getAdminTranslations("common"), getAdminLocale()]);
  const dateTime = adminDateTime(locale);
  const money = (cents: number) => adminMoney(cents, locale);
  const canWrite = can(user.role, "service.write");
  const canRefund = can(user.role, "refunds.create");
  const when = (date: Date | null) => (date ? dateTime.format(date) : t("returns.detail.notYet"));

  return (
    <>
      <AdminPageHeader
        title={`${request.number} · ${t(`returns.kinds.${request.kind}`)}`}
        breadcrumbs={[{ label: t("returns.detail.back"), href: SERVICE_ADMIN_ROUTES.returns }, { label: request.number }]}
        actions={<ToneBadge tone={ADMIN_RETURN_TONES[request.status]}>{common(`status.return.${request.status}`)}</ToneBadge>}
      />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardContent className="p-5">
              <DataList
                layout="grid"
                items={[
                  {
                    key: "order",
                    label: t("returns.detail.order"),
                    value: (
                      <Link href={SERVICE_ADMIN_ROUTES.order(request.orderId)} className="text-accent underline underline-offset-4">
                        {request.orderNumber}
                      </Link>
                    ),
                  },
                  {
                    key: "customer",
                    label: t("returns.detail.customer"),
                    value: request.userId ? (
                      <Link href={SERVICE_ADMIN_ROUTES.customer(request.userId)} className="break-all text-accent underline underline-offset-4">
                        {request.email}
                      </Link>
                    ) : (
                      <span className="break-all">{request.email}</span>
                    ),
                  },
                  { key: "reason", label: t("returns.detail.reason"), value: isReturnReason(request.reason) ? t(`returns.reasons.${request.reason}`) : request.reason },
                  { key: "status", label: t("returns.detail.status"), value: common(`status.return.${request.status}`) },
                ]}
              />
            </CardContent>
          </Card>

          <section aria-labelledby="return-items" className="flex flex-col gap-3">
            <h2 id="return-items" className="text-base font-semibold text-foreground">
              {t("returns.detail.items")}
            </h2>
            <Table label={t("returns.detail.items")}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("returns.detail.item")}</TableHead>
                  <TableHead align="right">{t("returns.detail.quantity")}</TableHead>
                  <TableHead>{t("returns.detail.itemReason")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {request.items.map((item) => (
                  <TableRow key={item.orderItemId}>
                    <TableCell>{item.name}</TableCell>
                    <TableCell align="right" className="tabular-nums">
                      {item.quantity}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{item.reason ?? "–"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>

          <section aria-labelledby="return-note" className="flex flex-col gap-2">
            <h2 id="return-note" className="text-base font-semibold text-foreground">
              {t("returns.detail.customerNote")}
            </h2>
            <p className="text-sm whitespace-pre-line text-foreground">{request.customerNote ?? t("returns.detail.noNote")}</p>
          </section>

          <Card>
            <CardContent className="flex flex-col gap-3 p-5">
              <h2 className="text-base font-semibold text-foreground">{t("returns.detail.timeline")}</h2>
              <DataList
                items={[
                  { key: "created", label: t("returns.detail.createdAt"), value: when(request.createdAt) },
                  { key: "approved", label: t("returns.detail.approvedAt"), value: when(request.approvedAt) },
                  { key: "received", label: t("returns.detail.receivedAt"), value: when(request.receivedAt) },
                  { key: "closed", label: t("returns.detail.closedAt"), value: when(request.closedAt) },
                ]}
              />
            </CardContent>
          </Card>
        </div>

        <aside className="flex flex-col gap-6">
          <Card>
            <CardContent className="flex flex-col gap-3 p-5">
              <h2 className="text-base font-semibold text-foreground">{t("returns.detail.refundTitle")}</h2>
              {request.refundId && request.refundAmountCents !== null ? (
                <p className="text-sm text-foreground">
                  {t("returns.detail.refundDone", {
                    amount: money(request.refundAmountCents),
                    status: request.refundStatus === "pending" || request.refundStatus === "succeeded" || request.refundStatus === "failed" ? t(`returns.detail.refundStatus.${request.refundStatus}`) : common("status.unknown"),
                  })}
                </p>
              ) : (
                <>
                  <DataList
                    items={[
                      { key: "items", label: t("returns.detail.refundItems"), value: money(request.refund.itemsCents) },
                      ...(request.refund.shippingCents > 0 ? [{ key: "shipping", label: t("returns.detail.refundShipping"), value: money(request.refund.shippingCents) }] : []),
                      { key: "amount", label: <strong>{t("returns.detail.refundAmount")}</strong>, value: <strong className="tabular-nums">{money(request.refund.amountCents)}</strong> },
                      { key: "remaining", label: t("returns.detail.refundRemaining"), value: money(request.refund.remainingCents) },
                    ]}
                  />
                  {request.status !== "received" ? <p className="text-xs text-muted-foreground">{t("returns.detail.refundWhen")}</p> : null}
                </>
              )}
              <p className="text-xs text-muted-foreground">{t("returns.detail.restockHint")}</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex flex-col gap-3 p-5">
              <h2 className="text-base font-semibold text-foreground">{t("returns.detail.actions")}</h2>
              {canWrite ? (
                <AdminIntlProvider namespaces={["service"]}>
                  <AdminReturnActions
                    returnId={request.id}
                    status={request.status}
                    staffNote={request.staffNote ?? ""}
                    labelUrl={request.labelUrl ?? ""}
                    refund={request.refund.amountCents > 0 && !request.refundId ? { amountLabel: money(request.refund.amountCents), allowed: canRefund } : null}
                  />
                </AdminIntlProvider>
              ) : (
                <Alert tone="info">{t("ticket.readOnly")}</Alert>
              )}
            </CardContent>
          </Card>
        </aside>
      </div>
    </>
  );
}
