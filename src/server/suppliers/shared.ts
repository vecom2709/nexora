import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { suppliers } from "@/db/schema";
import { decryptSecret } from "@/server/auth";
import { DomainError } from "@/server/contracts";
import type { SupplierRow } from "./adapters/types";

/** Validiert Eingaben an der Modulgrenze; Fehler werden zu DomainError("validation_error"). */
export function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new DomainError("validation_error", z.prettifyError(result.error), {
      issues: result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  return result.data;
}

export const uuidSchema = z.uuid();

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export async function loadSupplier(supplierId: string): Promise<SupplierRow> {
  const id = parseInput(uuidSchema, supplierId);
  const db = await getDb();
  const [row] = await db.select().from(suppliers).where(eq(suppliers.id, id)).limit(1);
  if (!row) throw new DomainError("supplier_not_found", `Lieferant ${id} nicht gefunden`, { supplierId: id });
  return row;
}

/** Entschluesselt die Zugangsdaten eines Lieferanten (JSON-Objekt aus Zeichenketten). */
export function decryptCredentials(supplier: SupplierRow): Record<string, string> | null {
  if (!supplier.credentialsEncrypted) return null;
  try {
    const parsed: unknown = JSON.parse(decryptSecret(supplier.credentialsEncrypted));
    return z.record(z.string(), z.string()).parse(parsed);
  } catch {
    throw new DomainError("supplier_credentials_invalid", "Zugangsdaten des Lieferanten sind nicht lesbar; bitte neu hinterlegen", {
      supplierId: supplier.id,
    });
  }
}

/**
 * HTTP-Authentifizierung fuer Feed-Abrufe aus den Zugangsdaten:
 * { username, password } -> Basic, { bearerToken } -> Bearer, { headerName, headerValue } -> eigener Header.
 */
export function authHeadersFromCredentials(credentials: Record<string, string> | null): Record<string, string> {
  if (!credentials) return {};
  const headers: Record<string, string> = {};
  if (credentials.username !== undefined && credentials.password !== undefined) {
    headers.authorization = `Basic ${Buffer.from(`${credentials.username}:${credentials.password}`, "utf8").toString("base64")}`;
  } else if (credentials.bearerToken !== undefined) {
    headers.authorization = `Bearer ${credentials.bearerToken}`;
  }
  if (credentials.headerName !== undefined && credentials.headerValue !== undefined && /^[A-Za-z0-9-]+$/.test(credentials.headerName)) {
    headers[credentials.headerName.toLowerCase()] = credentials.headerValue;
  }
  return headers;
}
