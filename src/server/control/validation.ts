import { z } from "zod";
import { DomainError } from "@/server/contracts";

/** Validiert Eingaben an der Modulgrenze; Fehler werden zu DomainError("validation_error"). */
export function parseControlInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new DomainError("validation_error", z.prettifyError(result.error), {
      issues: result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  return result.data;
}
