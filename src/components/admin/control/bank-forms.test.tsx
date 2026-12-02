import { readFileSync } from "node:fs";
import path from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { loadAdminMessages, type AdminLocale } from "@/i18n/admin-messages";
import { BankImportForm, BankImportReport, MatchForm, type BankImportResult } from "./bank-forms";

async function render(locale: AdminLocale, node: ReactNode): Promise<string> {
  const messages = await loadAdminMessages(locale, ["bank", "common"]);
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={messages as never} timeZone="Europe/Rome">
      {node}
    </NextIntlClientProvider>,
  );
}

const base: BankImportResult = {
  rows: 3,
  inserted: 2,
  duplicates: 1,
  matched: 0,
  errorCount: 0,
  errors: [],
  closingBalanceCents: null,
  accountIban: "IT60X0542811101000000123456",
  warnings: ["period_overlaps_other_account", "something_new"],
};

const noopAction = async () => ({ ok: true as const, data: undefined });

describe("Bank-Formulare", () => {
  it("Importformular hat ein optionales IBAN-Feld, das die Route liest", async () => {
    const markup = await render("de", <BankImportForm url="/admin/bank/import" />);
    expect(markup).toMatch(/<input[^>]*name="accountIban"/);
    expect(markup).not.toMatch(/<input[^>]*name="accountIban"[^>]*required/);
    expect(markup).toContain("IBAN des Kontos (optional)");
    const route = readFileSync(path.join(process.cwd(), "src/app/admin/(panel)/bank/import/route.ts"), "utf8");
    expect(route).toContain('form.get("accountIban")');
    expect(route).toMatch(/warnings: report\.warnings/);
  });

  it("zeigt Hinweise des Imports (bekannte uebersetzt, unbekannte mit Kennung)", async () => {
    const de = await render("de", <BankImportReport data={base} />);
    expect(de).toContain("überschneidet sich mit einem Auszug eines anderen Kontos");
    expect(de).toContain("Hinweis: something_new");
    expect(de).toContain("IT60X0542811101000000123456");
    const it_ = await render("it", <BankImportReport data={base} />);
    expect(it_).toContain("si sovrappone a un estratto di un altro conto");
    const clean = await render("de", <BankImportReport data={{ ...base, warnings: [], accountIban: null }} />);
    expect(clean).not.toContain("Hinweise:");
  });

  it("manueller Abgleich einer Auszahlung bietet die Bestaetigung eines abweichenden Betrags (Wert 'on')", async () => {
    const payout = await render("de", <MatchForm action={noopAction} transactionId="00000000-0000-4000-8000-000000000001" credit payouts={[{ id: "p1", label: "Auszahlung" }]} />);
    expect(payout).toMatch(/<input[^>]*type="checkbox"[^>]*name="confirmAmountMismatch"[^>]*value="on"|<input[^>]*name="confirmAmountMismatch"[^>]*value="on"[^>]*/);
    expect(payout).toContain("Abweichenden Betrag bestätigen");
    const debit = await render("it", <MatchForm action={noopAction} transactionId="00000000-0000-4000-8000-000000000002" credit={false} payouts={[]} />);
    expect(debit).not.toContain("confirmAmountMismatch");
  });
});
