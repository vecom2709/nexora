import { describe, expect, it } from "vitest";
import { MAX_COMPARE, parseCompareList, toggleCompareId } from "./compare-list";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("Vergleichsliste", () => {
  it("liest nur gueltige, eindeutige IDs und hoechstens vier", () => {
    expect(parseCompareList(null)).toEqual([]);
    expect(parseCompareList("kein json")).toEqual([]);
    expect(parseCompareList('{"a":1}')).toEqual([]);
    expect(parseCompareList(JSON.stringify([id(1), id(1).toUpperCase(), "x", 5, id(2), id(3), id(4), id(5)]))).toEqual([id(1), id(2), id(3), id(4)]);
  });

  it("fuegt hinzu, entfernt und meldet eine volle Liste", () => {
    let ids: string[] = [];
    for (let n = 1; n <= MAX_COMPARE; n++) ids = toggleCompareId(ids, id(n)).ids;
    expect(ids).toHaveLength(4);
    const full = toggleCompareId(ids, id(9));
    expect(full).toMatchObject({ full: true, added: false });
    expect(full.ids).toEqual(ids);
    const removed = toggleCompareId(ids, id(2).toUpperCase());
    expect(removed).toMatchObject({ removed: true });
    expect(removed.ids).toEqual([id(1), id(3), id(4)]);
    expect(toggleCompareId([], "ungueltig")).toMatchObject({ added: false, full: false, ids: [] });
  });
});
