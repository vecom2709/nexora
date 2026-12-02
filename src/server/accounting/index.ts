import "server-only";
import type { AccountingModule } from "@/server/contracts";
import { issueCreditNoteForRefund, issueDocumentForOrder } from "./documents";
import { recordLedgerEntry } from "./ledger";
import { renderInvoicePdf } from "./pdf";

/**
 * Finanzverwaltung und italienische Buchhaltung:
 * Verkaufsdokumente (Rechnung, Zahlungsbeleg, Gutschrift) mit lueckenlosen Nummernkreisen,
 * FatturaPA-XML, PDF, Finanzjournal, Ausgaben und Auswertungen.
 */

export { issueCreditNoteForRefund, issueDocumentForOrder, recordLedgerEntry, renderInvoicePdf };

export { BOLLO_CENTS, BOLLO_THRESHOLD_CENTS, markInvoiceExported, regenerateFatturapaXml, setSdiResult } from "./documents";
export {
  LEDGER_TYPES,
  MANUAL_LEDGER_TYPES,
  createCorrectionEntry,
  getLedgerEntry,
  listLedgerEntries,
  reverseLedgerEntry,
  type CorrectionEntryInput,
  type LedgerEntry,
  type LedgerListItem,
  type LedgerListQuery,
  type LedgerType,
} from "./ledger";
export {
  assertPeriodOpen,
  isDateLocked,
  ledgerDateInOpenPeriod,
  listAccountingPeriods,
  lockAccountingPeriod,
  lockedPeriodsBetween,
  unlockAccountingPeriod,
  type AccountingPeriodView,
  type ActorRef,
} from "./periods";
export {
  DASHBOARD_GRANULARITIES,
  MAX_BUCKETS,
  expenseGroupOf,
  getFinanceDashboard,
  type DashboardGranularity,
  type ExpenseGroup,
  type FinanceBucket,
  type FinanceDashboard,
  type FinanceFigures,
} from "./dashboard";
export { getEInvoiceBollo } from "./bollo";
export { DASHBOARD_METRICS, dashboardCsv, dashboardPdf, dashboardXlsx, type DashboardExportLabels, type DashboardMetric } from "./dashboard-export";
export type { SellerSnapshot } from "./shared";

export {
  createExpense,
  deleteExpense,
  getExpense,
  listExpenseRevisions,
  listExpenses,
  updateExpense,
  type CreateExpenseInput,
  type Expense,
  type ExpenseChangeMeta,
  type ExpenseRevision,
  type ListExpensesQuery,
  type UpdateExpenseInput,
} from "./expenses";

export {
  FORFETTARIO_IMMEDIATE_EXIT_CENTS,
  getCorrispettiviRegister,
  getForfettarioOverview,
  getOssReport,
  getProfitAndLoss,
  getVatSummary,
  type CorrispettiviRegister,
  type CorrispettiviRow,
  type ForfettarioOverview,
  type ForfettarioWarningLevel,
  type OssReport,
  type OssReportRow,
  type ProfitAndLoss,
  type ProfitAndLossFigures,
  type VatPeriod,
  type VatSummary,
} from "./reports";

export {
  exportCorrispettiviCsv,
  exportFatturapaZipEntries,
  exportForfettarioOverviewCsv,
  exportInvoicesCsv,
  exportLedgerCsv,
  exportOssReportCsv,
  exportProfitAndLossCsv,
  exportVatSummaryCsv,
  getInvoice,
  listInvoices,
  type Invoice,
  type InvoiceFilter,
  type InvoiceListItem,
  type Pagination,
} from "./exports";

const _contract: AccountingModule = { issueDocumentForOrder, issueCreditNoteForRefund, renderInvoicePdf, recordLedgerEntry };
void _contract;
