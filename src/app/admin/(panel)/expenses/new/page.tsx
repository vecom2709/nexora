import type { Metadata } from "next";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { ExpenseForm } from "@/components/admin/finance/expense-form";
import { EXPENSE_COUNTRIES } from "@/components/admin/finance/expense-input";
import { countryLabel, todayIso } from "@/components/admin/finance/format";
import { NoAccess, pageAccess } from "@/components/admin/finance/access";
import { Card, CardContent } from "@/components/ui/card";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { createExpenseAction } from "../actions";

export const metadata: Metadata = { title: "Ausgabe erfassen" };
export const dynamic = "force-dynamic";

export default async function NewExpensePage() {
  const access = await pageAccess("expenses.write");
  if (!access.ok) return <NoAccess />;
  const today = todayIso();
  const countries = EXPENSE_COUNTRIES.map((code) => ({ value: code, label: countryLabel(code) })).sort((a, b) => a.label.localeCompare(b.label, "de"));

  return (
    <>
      <AdminPageHeader
        title="Ausgabe erfassen"
        description="Die Ausgabe wird mit dem Belegdatum im Journal gebucht. Im Regime ordinario zählt nur italienische IVA (Lieferantenland IT oder ohne Angabe) als Vorsteuer; ausländische Umsatzsteuer wird nachrichtlich ausgewiesen. Im Regime forfettario zählt der Bruttobetrag als Aufwand."
        breadcrumbs={[{ label: "Ausgaben", href: ADMIN_ROUTES.expenses }, { label: "Neu" }]}
      />
      <Card className="max-w-3xl">
        <CardContent className="pt-6">
          <ExpenseForm
            action={createExpenseAction}
            values={{ date: today, vendor: "", description: "", category: "", documentNumber: "", net: "", vat: "", vendorCountry: "IT" }}
            countries={countries}
            listHref={ADMIN_ROUTES.expenses}
            today={today}
            submitLabel="Ausgabe speichern"
            savedNotice="created"
          />
        </CardContent>
      </Card>
    </>
  );
}
