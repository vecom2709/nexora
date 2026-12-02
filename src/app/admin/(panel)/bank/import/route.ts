import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { BankImportResult } from "@/components/admin/control/bank-forms";
import { BANK_UPLOAD_MAX_BYTES } from "@/components/admin/control/bank-limits";
import { decodeUpload, jsonResult, readUpload } from "@/components/admin/ops/server-helpers";
import { runAction } from "@/lib/ui/action";
import { assertSameOrigin, rateLimit, requirePermission } from "@/server/auth";
import { currentIpOrNull, writeAudit } from "@/server/auth/audit";
import { importStatement } from "@/server/bank";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAPPING_KEYS = [
  "bookingDate",
  "valueDate",
  "amount",
  "credit",
  "debit",
  "creditDebitIndicator",
  "description",
  "counterparty",
  "reference",
  "balance",
  "_delimiter",
  "_dateFormat",
  "_decimal",
] as const;

const formatSchema = z.enum(["csv", "camt053"]);

/** Kontoauszug importieren (multipart: file, format, map_<feld>). Danach automatischer Abgleich mit Stripe-Auszahlungen. */
export async function POST(request: Request): Promise<Response> {
  const result = await runAction<BankImportResult>(async () => {
    assertSameOrigin(request);
    const actor = await requirePermission("finance.write");
    await rateLimit(`bank-import:${actor.id}`, 20, 3600);
    const { file, form } = await readUpload(request, BANK_UPLOAD_MAX_BYTES);
    const format = formatSchema.parse(form.get("format") ?? "csv");
    const mapping: Record<string, string> = {};
    for (const key of MAPPING_KEYS) {
      const value = form.get(`map_${key}`);
      if (typeof value === "string" && value.trim() !== "") mapping[key] = value === "\t" ? "\t" : value.trim();
    }
    const ibanRaw = form.get("accountIban");
    const accountIban = typeof ibanRaw === "string" && ibanRaw.trim() !== "" ? ibanRaw.trim().slice(0, 40) : undefined;
    const content = await decodeUpload(file);
    const report = await importStatement(
      { filename: file.name.slice(0, 200) || "auszug", content },
      format,
      { actorId: actor.id, csvMapping: format === "csv" && Object.keys(mapping).length > 0 ? mapping : undefined, accountIban },
    );
    await writeAudit({
      action: "bank.statement_imported",
      entity: "bank_import",
      entityId: report.importId,
      data: { fileName: file.name.slice(0, 200), format, rows: report.rows, inserted: report.inserted, duplicates: report.duplicates, matched: report.matched, errorCount: report.errors.length, accountIban: report.accountIban, warnings: report.warnings },
      actorId: actor.id,
      actorEmail: actor.email,
      ip: await currentIpOrNull(),
    });
    revalidatePath("/admin/bank");
    revalidatePath("/admin");
    return {
      rows: report.rows,
      inserted: report.inserted,
      duplicates: report.duplicates,
      matched: report.matched,
      errorCount: report.errors.length,
      errors: report.errors.slice(0, 25).map((e) => ({ line: e.line, message: e.message.slice(0, 200) })),
      closingBalanceCents: report.closingBalance?.amountCents ?? null,
      accountIban: report.accountIban,
      warnings: report.warnings.slice(0, 10),
    };
  });
  return jsonResult(result);
}
