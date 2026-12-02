import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { NoAccess, pageAccess } from "@/components/admin/finance/access";
import { DeleteExpenseForm, ExpenseForm } from "@/components/admin/finance/expense-form";
import { EXPENSE_COUNTRIES } from "@/components/admin/finance/expense-input";
import { findExpense } from "@/components/admin/finance/expense-lookup";
import { countryLabel, formatDateTime, formatDay, todayIso } from "@/components/admin/finance/format";
import { dateTimeIn, moneyIn } from "@/components/admin/finance/i18n-format";
import { centsToInput } from "@/components/admin/finance/inputs";
import { isoParam, type SearchParams } from "@/components/admin/finance/params";
import { Section } from "@/components/admin/finance/parts";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { listExpenseRevisions, type ExpenseRevision } from "@/server/accounting";
import { deleteExpenseAction, updateExpenseAction } from "../actions";

export const metadata: Metadata = { title: "Ausgabe bearbeiten" };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONEY_FIELDS = new Set(["netCents", "vatCents", "totalCents"]);
const FIELDS = ["date", "vendor", "description", "category", "documentNumber", "netCents", "vatCents", "totalCents", "vendorCountry"] as const;

/** Geaenderte Felder einer Revision als "Feld: alt -> neu". */
function changedFields(revision: ExpenseRevision, format: (field: string, value: unknown) => string): { field: string; before: string; after: string }[] {
  const before = revision.before ?? {};
  const after = revision.after ?? {};
  return FIELDS.filter((f) => JSON.stringify(before[f] ?? null) !== JSON.stringify(after[f] ?? null)).map((f) => ({
    field: f,
    before: format(f, before[f]),
    after: format(f, after[f]),
  }));
}

export default async function ExpenseDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const access = await pageAccess("expenses.read");
  if (!access.ok) return <NoAccess />;
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const expense = await findExpense(id, isoParam(await searchParams, "date"));
  if (!expense) notFound();
  const [t, lang, revisions] = await Promise.all([getAdminTranslations("finance"), getAdminLocale(), listExpenseRevisions(expense.id)]);
  const canWrite = access.can("expenses.write");

  const today = todayIso();
  const codes = expense.vendorCountry && !EXPENSE_COUNTRIES.includes(expense.vendorCountry) ? [...EXPENSE_COUNTRIES, expense.vendorCountry] : EXPENSE_COUNTRIES;
  const countries = codes.map((code) => ({ value: code, label: countryLabel(code) })).sort((a, b) => a.label.localeCompare(b.label, "de"));
  const formatValue = (field: string, value: unknown): string => {
    if (value === null || value === undefined || value === "") return "–";
    if (MONEY_FIELDS.has(field) && typeof value === "number") return moneyIn(value, lang);
    return String(value);
  };

  return (
    <>
      <AdminPageHeader
        title="Ausgabe bearbeiten"
        description={`${expense.vendor} · Beleg vom ${formatDay(expense.date)} · erfasst am ${formatDateTime(expense.createdAt)}`}
        breadcrumbs={[{ label: "Ausgaben", href: ADMIN_ROUTES.expenses }, { label: expense.vendor }]}
      />
      <div className="flex max-w-4xl flex-col gap-8">
        {canWrite ? (
          <Card>
            <CardContent className="pt-6">
              <ExpenseForm
                action={updateExpenseAction}
                values={{
                  id: expense.id,
                  date: expense.date,
                  vendor: expense.vendor,
                  description: expense.description,
                  category: expense.category,
                  documentNumber: expense.documentNumber ?? "",
                  net: centsToInput(expense.netCents),
                  vat: expense.vatCents === 0 ? "" : centsToInput(expense.vatCents),
                  vendorCountry: expense.vendorCountry ?? "",
                }}
                countries={countries}
                listHref={ADMIN_ROUTES.expenses}
                today={today}
                submitLabel="Änderungen speichern"
                savedNotice="updated"
                reason={{ label: t("expenses.reasonLabel"), hint: t("expenses.reasonHint") }}
              />
            </CardContent>
          </Card>
        ) : (
          <p className="text-sm text-muted-foreground">{t("readOnly")}</p>
        )}

        <Section title={t("expenses.historyTitle")} description={t("expenses.historyDescription")}>
          {revisions.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-5 py-6 text-sm text-muted-foreground">{t("expenses.historyEmpty")}</p>
          ) : (
            <div className="overflow-x-auto">
              <Table label={t("expenses.historyTitle")}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("expenses.when")}</TableHead>
                    <TableHead>{t("expenses.what")}</TableHead>
                    <TableHead>{t("expenses.reason")}</TableHead>
                    <TableHead>{t("expenses.changes")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {revisions.map((revision) => {
                    const action = revision.action === "create" || revision.action === "update" || revision.action === "delete" ? revision.action : "update";
                    const changes = revision.action === "update" ? changedFields(revision, formatValue) : [];
                    return (
                      <TableRow key={revision.id}>
                        <TableCell className="whitespace-nowrap">{dateTimeIn(revision.createdAt, lang)}</TableCell>
                        <TableCell>
                          <Badge tone={action === "delete" ? "danger" : action === "create" ? "success" : "info"}>{t(`expenses.action.${action}`)}</Badge>
                        </TableCell>
                        <TableCell className="max-w-xs break-words">{revision.reason ?? t("expenses.noReason")}</TableCell>
                        <TableCell>
                          {changes.length === 0 ? (
                            "–"
                          ) : (
                            <ul className="flex flex-col gap-1 text-sm">
                              {changes.map((c) => (
                                <li key={c.field}>
                                  <span className="font-medium">{t(`expenses.fields.${c.field}`)}:</span> {c.before} → {c.after}
                                </li>
                              ))}
                            </ul>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </Section>

        {canWrite ? (
          <Section
            title="Ausgabe löschen"
            description="Entfernt die Ausgabe. Die Journalbuchung bleibt erhalten und wird per Gegenbuchung storniert; die Änderungshistorie bleibt bestehen. In gesperrten Monaten nicht möglich."
          >
            <DeleteExpenseForm
              action={deleteExpenseAction}
              id={expense.id}
              listHref={ADMIN_ROUTES.expenses}
              reason={{ label: t("expenses.deleteReasonLabel"), hint: t("expenses.reasonHint") }}
            />
          </Section>
        ) : null}
      </div>
    </>
  );
}
