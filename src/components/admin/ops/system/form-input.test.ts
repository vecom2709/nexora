import { describe, expect, it } from "vitest";
import { bpField, centsField, intField, optionalBpField, optionalCentsField, optionalEmailField, requiredEmailField } from "./form-input";
import { bpToInput, centsToInput, fmtBytes } from "./format";

describe("Formulareingaben", () => {
  it("Euro-Betraege werden zu Integer-Cent", () => {
    expect(centsField.parse("12,50")).toBe(1250);
    expect(centsField.parse("1.234,56")).toBe(123456);
    expect(centsField.parse("0")).toBe(0);
    expect(centsField.parse("")).toBe(0);
    expect(centsField.safeParse("-5").success).toBe(false);
    expect(centsField.safeParse("abc").success).toBe(false);
    expect(optionalCentsField.parse("")).toBeNull();
    expect(optionalCentsField.parse("3")).toBe(300);
  });

  it("Prozente werden zu Basispunkten", () => {
    expect(bpField.parse("22")).toBe(2200);
    expect(bpField.parse("12,5")).toBe(1250);
    expect(bpField.parse("0,25 %")).toBe(25);
    expect(bpField.parse("")).toBe(0);
    expect(bpField.safeParse("101").success).toBe(false);
    expect(bpField.safeParse("1,234").success).toBe(false);
    expect(optionalBpField.parse("")).toBeNull();
  });

  it("Ganzzahlen und E-Mail-Adressen", () => {
    expect(intField(30, 100).parse("45")).toBe(45);
    expect(intField(30, 100).safeParse("10").success).toBe(false);
    expect(intField(30, 100).safeParse("4.5").success).toBe(false);
    expect(optionalEmailField.parse("")).toBe("");
    expect(optionalEmailField.parse(" Info@Nexora.example ")).toBe("info@nexora.example");
    expect(optionalEmailField.safeParse("kein-at").success).toBe(false);
    const missing = requiredEmailField.safeParse("");
    expect(missing.success).toBe(false);
    expect(missing.error?.issues[0]?.message).toBe("validation.required");
  });

  it("Rueckumwandlung fuer Formularfelder und Groessen", () => {
    expect(centsToInput(1250)).toBe("12,50");
    expect(centsToInput(null)).toBe("");
    expect(bpToInput(1250)).toBe("12,5");
    expect(bpToInput(null)).toBe("");
    expect(fmtBytes(null, "de")).toBeNull();
    expect(fmtBytes(512, "de")).toBe("512 B");
    expect(fmtBytes(1536, "it")).toBe("1,5 KB");
  });
});
