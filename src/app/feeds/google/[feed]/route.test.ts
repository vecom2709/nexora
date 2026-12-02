import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, createTestDb } from "@/db/testing";
import type { Db } from "@/db";
import { seedProduct, seedShippingRate } from "@/server/marketing/test-helpers";
import { GET } from "./route";

let db: Db;

beforeAll(async () => {
  process.env.APP_URL = "https://shop.example";
  db = await createTestDb();
  await seedShippingRate(db);
  await seedProduct(db, { variants: [{ sku: "ROUTE-1" }] });
});

afterAll(async () => {
  await closeDb();
});

function call(feed: string) {
  return GET(new Request(`https://shop.example/feeds/google/${feed}`), { params: Promise.resolve({ feed }) });
}

describe("GET /feeds/google/[locale].xml", () => {
  it("liefert den Feed als XML", async () => {
    const response = await call("it.xml");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/xml; charset=utf-8");
    const body = await response.text();
    expect(body).toContain("<g:id>ROUTE-1</g:id>");
    expect(body).toContain('xmlns:g="http://base.google.com/ns/1.0"');
  });

  it("404 fuer unbekannte Sprachen und Formate", async () => {
    for (const feed of ["xx.xml", "it.json", "it", "../it.xml"]) {
      expect((await call(feed)).status, feed).toBe(404);
    }
  });
});
