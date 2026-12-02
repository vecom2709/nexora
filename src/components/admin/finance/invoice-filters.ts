import { isoToDate } from "./format";
import { enumParam, isoParam, searchParam, type SearchParams } from "./params";

export const DOCUMENT_TYPES = ["invoice", "credit_note", "receipt"] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const SDI_STATUSES = ["not_required", "pending", "exported", "sent", "delivered", "rejected"] as const;
export type SdiStatus = (typeof SDI_STATUSES)[number];

/** Filter der Dokumentenliste, wie sie in der Adresse stehen (alles optional). */
export type InvoiceFilterView = {
  type?: DocumentType;
  sdi?: SdiStatus;
  from?: string;
  to?: string;
  q?: string;
};

/** Filter in der Form, die das Buchhaltungsmodul erwartet. */
export type InvoiceModuleFilter = {
  type?: DocumentType;
  sdiStatus?: SdiStatus;
  from?: Date;
  to?: Date;
  search?: string;
};

/**
 * Liest die Filter aus den searchParams. Unbekannte Werte werden ignoriert; liegt "von" nach "bis",
 * entfaellt der Zeitraum und `invalidPeriod` ist gesetzt.
 */
export function invoiceFiltersFrom(params: SearchParams): { view: InvoiceFilterView; filter: InvoiceModuleFilter; invalidPeriod: boolean } {
  const view: InvoiceFilterView = {
    type: enumParam(params, "type", DOCUMENT_TYPES),
    sdi: enumParam(params, "sdi", SDI_STATUSES),
    from: isoParam(params, "from"),
    to: isoParam(params, "to"),
    q: searchParam(params),
  };
  let invalidPeriod = false;
  if (view.from && view.to && view.from > view.to) {
    invalidPeriod = true;
    view.from = undefined;
    view.to = undefined;
  }
  return {
    view,
    invalidPeriod,
    filter: {
      type: view.type,
      sdiStatus: view.sdi,
      from: view.from ? isoToDate(view.from) : undefined,
      to: view.to ? isoToDate(view.to) : undefined,
      search: view.q,
    },
  };
}
