import type { Metadata } from "next";
import { pagePermission } from "@/components/admin/ops/page-guard";
import { Section } from "@/components/admin/ops/page-parts";
import { EMPTY_SUPPLIER, SupplierForm } from "@/components/admin/ops/supplier-form";
import { selectableAdapters } from "@/components/admin/ops/supplier-view";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { listAdapters } from "@/server/suppliers";

export const metadata: Metadata = { title: "Lieferant anlegen" };
export const dynamic = "force-dynamic";

export default async function NewSupplierPage() {
  await pagePermission("suppliers.write");
  const adapters = selectableAdapters(listAdapters());

  return (
    <>
      <AdminPageHeader
        title="Lieferant anlegen"
        description="Stammdaten und Anbindung erfassen. Die Feldzuordnung eines Feeds folgt im nächsten Schritt auf der Detailseite."
        breadcrumbs={[{ label: "Lieferanten", href: ADMIN_ROUTES.suppliers }, { label: "Neu" }]}
      />
      <Section id="supplier" title="Lieferant" className="max-w-4xl">
        <SupplierForm values={EMPTY_SUPPLIER} adapters={adapters} />
      </Section>
    </>
  );
}
