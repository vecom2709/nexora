import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { DomainError } from "@/server/contracts";
import { actionError, fieldError, runAction, zodFieldErrors } from "./action";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("runAction", () => {
  it("liefert das Ergebnis bei Erfolg", async () => {
    await expect(runAction(async () => ({ id: "1" }))).resolves.toEqual({ ok: true, data: { id: "1" } });
    await expect(runAction(() => 42)).resolves.toEqual({ ok: true, data: 42 });
  });

  it("uebersetzt DomainError in dessen Code und gibt die interne Meldung nicht preis", async () => {
    const result = await runAction(async () => {
      throw new DomainError("out_of_stock", "Variante v1: Bestand 0", { variantId: "v1" });
    });
    expect(result).toEqual({ ok: false, code: "out_of_stock" });
  });

  it("gibt die Meldung nur auf ausdruecklichen Wunsch (Verwaltung) mit", async () => {
    const withMessage = await runAction(
      () => {
        throw new DomainError("conflict", "Rechnung bereits ausgestellt");
      },
      { exposeMessage: true },
    );
    expect(withMessage).toEqual({ ok: false, code: "conflict", message: "Rechnung bereits ausgestellt" });

    // Ohne eigene Meldung entspricht message dem Code - das ist keine brauchbare Meldung.
    const withoutMessage = await runAction(
      () => {
        throw new DomainError("conflict");
      },
      { exposeMessage: true },
    );
    expect(withoutMessage).toEqual({ ok: false, code: "conflict" });
  });

  it("wandelt ZodError in Feldfehler", async () => {
    const schema = z.object({
      email: z.email(),
      address: z.object({ city: z.string().min(1) }),
    });
    const result = await runAction(() => schema.parse({ email: "x", address: { city: "" } }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("validation");
    expect(Object.keys(result.fieldErrors ?? {}).sort()).toEqual(["address.city", "email"]);
    expect(fieldError(result, "email")).toEqual(expect.any(String));
    expect(fieldError(result, "missing")).toBeUndefined();
  });

  it("loggt unerwartete Fehler und verraet keine Details", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await runAction(async () => {
      throw new Error("connection refused: postgres://user:secret@db");
    });
    expect(result).toEqual({ ok: false, code: "internal" });
    expect(JSON.stringify(result)).not.toContain("secret");
    expect(log).toHaveBeenCalledOnce();
  });

  it("reicht Weiterleitungen von Next unveraendert durch", async () => {
    const { redirect } = await import("next/navigation");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      runAction(() => {
        redirect("/de/cart");
      }),
    ).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });
    expect(log).not.toHaveBeenCalled();
  });
});

describe("Hilfen", () => {
  it("legt Fehler ohne Pfad unter _form ab", () => {
    const schema = z.object({ a: z.string(), b: z.string() }).refine((v) => v.a === v.b, { message: "ungleich" });
    const parsed = schema.safeParse({ a: "1", b: "2" });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(zodFieldErrors(parsed.error)).toEqual({ _form: ["ungleich"] });
  });

  it("baut Fehlerergebnisse und liest Feldfehler nur aus Fehlern", () => {
    expect(actionError("terms_required")).toEqual({ ok: false, code: "terms_required" });
    const failure = actionError("validation", { fieldErrors: { email: ["Pflichtfeld", "zu kurz"] } });
    expect(fieldError(failure, "email")).toBe("Pflichtfeld");
    expect(fieldError({ ok: true, data: null }, "email")).toBeUndefined();
    expect(fieldError(null, "email")).toBeUndefined();
  });
});
