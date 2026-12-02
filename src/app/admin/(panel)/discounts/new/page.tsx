import type { Metadata } from "next";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { DiscountForm } from "@/components/admin/commerce/discount-form";
import { Panel } from "@/components/admin/commerce/list-parts";
import { requirePermissionPage } from "@/components/admin/commerce/lib/guard";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { saveDiscountAction } from "../actions";

export const metadata: Metadata = { title: "Neuer Rabattcode" };

export default async function AdminDiscountNewPage() {
  await requirePermissionPage("marketing.write");
  return (
    <>
      <AdminPageHeader
        title="Neuer Rabattcode"
        description="Der Nachlass wird auf den Warenwert angerechnet, nicht auf die Versandkosten."
        breadcrumbs={[{ label: "Rabatte", href: ADMIN_ROUTES.discounts }, { label: "Neuer Rabattcode" }]}
      />
      <Panel title="Rabattcode" className="max-w-4xl">
        <DiscountForm
          action={saveDiscountAction}
          cancelHref={ADMIN_ROUTES.discounts}
          values={{ id: null, code: "", type: "percent", value: "", minOrder: "", startsAt: "", endsAt: "", maxUses: "", active: true }}
        />
      </Panel>
    </>
  );
}
