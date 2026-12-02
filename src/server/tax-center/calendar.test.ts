import { describe, expect, it } from "vitest";
import { buildDeadlines, easterSunday, italianHolidays, nextBusinessDay, shiftDueDate, type CalendarOptions } from "./calendar";

const forfettario: CalendarOptions = { regime: "forfettario", ossRegistered: true, ivaPeriodicity: null, crossBorderReporting: false, inpsReduction35: false };

describe("Steuerkalender (rein)", () => {
  it("berechnet Ostern, Feiertage und den naechsten Werktag", () => {
    expect(easterSunday(2024)).toBe("2024-03-31");
    expect(easterSunday(2026)).toBe("2026-04-05");
    expect(easterSunday(2027)).toBe("2027-03-28");
    expect(italianHolidays(2026).has("2026-04-06")).toBe(true);
    expect(nextBusinessDay("2024-06-30")).toBe("2024-07-01");
    expect(nextBusinessDay("2026-10-31")).toBe("2026-11-02");
    expect(nextBusinessDay("2026-12-26")).toBe("2026-12-28");
    expect(shiftDueDate("2026-08-16", { payment: true, shift: true })).toBe("2026-08-20");
    expect(shiftDueDate("2026-08-16", { payment: false, shift: true })).toBe("2026-08-17");
    expect(shiftDueDate("2026-01-31", { payment: false, shift: false })).toBe("2026-01-31");
  });

  it("legt die Fristen des regime forfettario mit Rechtsgrundlage und Bestaetigungshinweis an", () => {
    const list = buildDeadlines(2026, forfettario);
    const by = (key: string) => list.find((d) => d.dedupeKey === key);
    expect(by("inps_fissi:2025:4")?.dueDate).toBe("2026-02-16");
    expect(by("inps_fissi:2026:2")?.dueDate).toBe("2026-08-20");
    expect(by("imposta_sostitutiva_saldo:2025:0")?.dueDate).toBe("2026-06-30");
    expect(by("imposta_sostitutiva_acconto2:2026:2")?.dueDate).toBe("2026-11-30");
    // 28.02.2026 ist ein Samstag -> Montag 02.03.
    expect(by("bollo_efatture:2025:4")?.dueDate).toBe("2026-03-02");
    // OSS: keine Verschiebung (31.01.2026 ist Samstag).
    expect(by("oss_dichiarazione:2025:4")?.dueDate).toBe("2026-01-31");
    expect(by("dichiarazione_redditi:2025:0")?.dueDate).toBe("2026-11-02");
    expect(list.some((d) => d.kind.startsWith("iva_") || d.kind.startsWith("irpef_"))).toBe(false);
    expect(list.some((d) => d.kind === "esterometro" || d.kind === "inps_riduzione_domanda")).toBe(false);
    for (const d of list) {
      expect(d.description).toMatch(/Riferimento normativo/);
      expect(d.description).toMatch(/Commercialista zu bestaetigen/);
    }
    expect(new Set(list.map((d) => d.dedupeKey)).size).toBe(list.length);
    expect([...list].map((d) => d.dueDate)).toEqual([...list].map((d) => d.dueDate).sort());
  });

  it("ordinario mit IVA-Periodizitaet, Esterometro und INPS-Reduzierung nur wo zutreffend", () => {
    const quarterly = buildDeadlines(2026, { regime: "ordinario", ossRegistered: false, ivaPeriodicity: "quarterly", crossBorderReporting: true, inpsReduction35: true });
    const kinds = new Set(quarterly.map((d) => d.kind));
    expect(kinds.has("irpef_saldo")).toBe(true);
    expect(kinds.has("imposta_sostitutiva_saldo")).toBe(false);
    expect(kinds.has("oss_dichiarazione")).toBe(false);
    // Reduzierung gilt nur im regime forfettario.
    expect(kinds.has("inps_riduzione_domanda")).toBe(false);
    expect(quarterly.find((d) => d.dedupeKey === "iva_liquidazione:2026:1")?.dueDate).toBe("2026-05-18");
    expect(quarterly.find((d) => d.dedupeKey === "iva_saldo_annuale:2025:0")?.dueDate).toBe("2026-03-16");
    expect(quarterly.find((d) => d.dedupeKey === "iva_acconto:2026:0")?.dueDate).toBe("2026-12-28");
    expect(quarterly.filter((d) => d.kind === "esterometro")).toHaveLength(12);
    expect(quarterly.filter((d) => d.kind === "iva_liquidazione")).toHaveLength(3);

    const monthly = buildDeadlines(2026, { regime: "ordinario", ossRegistered: false, ivaPeriodicity: "monthly", crossBorderReporting: false, inpsReduction35: false });
    expect(monthly.filter((d) => d.kind === "iva_liquidazione")).toHaveLength(12);
    expect(monthly.find((d) => d.dedupeKey === "iva_liquidazione:2025:12")?.dueDate).toBe("2026-01-16");

    const noPeriodicity = buildDeadlines(2026, { regime: "ordinario", ossRegistered: false, ivaPeriodicity: null, crossBorderReporting: false, inpsReduction35: false });
    expect(noPeriodicity.some((d) => d.kind === "iva_liquidazione")).toBe(false);
    expect(noPeriodicity.some((d) => d.kind === "dichiarazione_iva")).toBe(true);

    const reduced = buildDeadlines(2026, { ...forfettario, inpsReduction35: true });
    expect(reduced.some((d) => d.kind === "inps_riduzione_domanda")).toBe(true);
  });
});
