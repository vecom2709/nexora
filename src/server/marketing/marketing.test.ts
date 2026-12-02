import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, createTestDb } from "@/db/testing";
import type { Db } from "@/db";
import {
  abandonedCartNotices,
  campaigns,
  cartItems,
  carts,
  contentDrafts,
  discountCodes,
  emailLog,
  jobs,
  marketingConsents,
  orderItems,
  orders,
  productImages,
  products,
  productTranslations,
  settings as settingsTable,
  users,
  variants,
} from "@/db/schema";
import { DomainError } from "@/server/contracts";
import { listRegisteredJobTypes } from "@/server/jobs";
import { updateSettings } from "@/server/settings";
import { seedCart, seedCategory, seedOrder, seedProduct, seedUser } from "./test-helpers";

const mocks = vi.hoisted(() => ({ sendMail: vi.fn() }));
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: mocks.sendMail }) } }));

import {
  abandonedCartDedupeKey,
  approveContentDraft,
  confirmConsent,
  createCampaign,
  findValidConsent,
  generateContentDrafts,
  getAbandonedCartStats,
  getCampaignPerformance,
  getConsentStats,
  getMarketingPerformance,
  listCampaigns,
  listContentDrafts,
  markContentPublishedManually,
  recordConsent,
  renderDraft,
  runAbandonedCart,
  signUnsubscribeToken,
  updateCampaign,
  updateContentDraft,
  verifyUnsubscribeToken,
  withdrawConsent,
} from "./index";

let db: Db;
const HOUR = 60 * 60 * 1000;

type SentMail = { to: string; subject: string; text: string; html: string; headers: Record<string, string> };
function sentMails(): SentMail[] {
  return mocks.sendMail.mock.calls.map((call) => call[0] as SentMail);
}
function linkFrom(text: string, path: string): string {
  const match = new RegExp(`https://shop\\.example/[a-z]{2}${path.replace(/\//g, "\\/")}\\?token=([^\\s]+)`).exec(text);
  if (!match?.[1]) throw new Error(`Link ${path} fehlt in:\n${text}`);
  return decodeURIComponent(match[1]);
}

beforeAll(async () => {
  process.env.APP_URL = "https://shop.example";
  db = await createTestDb();
});

afterAll(async () => {
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_FROM;
  await closeDb();
});

beforeEach(async () => {
  for (const table of [abandonedCartNotices, contentDrafts, campaigns, discountCodes, orderItems, orders, cartItems, carts, marketingConsents, emailLog, jobs, productImages, variants, productTranslations, products, users, settingsTable]) {
    await db.delete(table);
  }
  mocks.sendMail.mockReset();
  mocks.sendMail.mockResolvedValue({});
  process.env.SMTP_HOST = "smtp.test";
  process.env.SMTP_FROM = "shop@example.com";
  await updateSettings({ company: { legalName: "NEXORA S.r.l.", vatNumber: "12345678901" } });
});

async function confirmedConsent(email: string, locale: "it" | "de" = "it"): Promise<string> {
  const { consentId, token } = await recordConsent({ email, source: "footer", locale, consentVersion: "v1" });
  await confirmConsent(token);
  return consentId;
}

describe("Einwilligungen (Double-Opt-in)", () => {
  it("speichert unbestaetigt mit Nachweis und verschickt die Bestaetigungsmail", async () => {
    const result = await recordConsent({ email: " Anna@Example.com ", source: "footer", locale: "de", consentVersion: "newsletter-1" });
    expect(result.confirmation).toBe("sent");
    const [row] = await db.select().from(marketingConsents);
    expect(row).toMatchObject({ email: "anna@example.com", source: "footer", consentVersion: "newsletter-1", locale: "de", confirmedAt: null, withdrawnAt: null });
    expect(row?.tokenHash).not.toBe(result.token);
    expect(await findValidConsent("anna@example.com")).toBeNull();

    const [mail] = sentMails();
    expect(mail?.to).toBe("anna@example.com");
    expect(mail?.subject).toContain("Newsletter-Anmeldung");
    expect(linkFrom(mail!.text, "/newsletter/confirm")).toBe(result.token);
    expect(mail?.text).toContain("NEXORA S.r.l.");
    expect(mail?.headers["List-Unsubscribe"]).toBeUndefined();
    const [log] = await db.select().from(emailLog);
    expect(log).toMatchObject({ template: "marketing_confirm", status: "sent", entity: "marketing_consent" });
  });

  it("bestaetigt ueber das Token (idempotent) und lehnt unbekannte/abgelaufene Tokens ab", async () => {
    const { token, consentId } = await recordConsent({ email: "b@example.com", source: "checkout", locale: "it" });
    expect(await confirmConsent(token)).toEqual({ consentId, locale: "it", alreadyConfirmed: false });
    expect((await confirmConsent(token)).alreadyConfirmed).toBe(true);
    expect((await findValidConsent("B@example.com"))?.id).toBe(consentId);
    await expect(confirmConsent("x".repeat(43))).rejects.toMatchObject({ code: "consent_not_found" });

    const old = await recordConsent({ email: "c@example.com", source: "checkout", locale: "it" });
    await expect(confirmConsent(old.token, new Date(Date.now() + 31 * 24 * HOUR))).rejects.toMatchObject({ code: "consent_not_found" });
  });

  it("meldet Mailfehler im Ergebnis, ohne die Einwilligung zu verlieren", async () => {
    mocks.sendMail.mockRejectedValueOnce(new Error("SMTP down"));
    const result = await recordConsent({ email: "d@example.com", source: "footer", locale: "it" });
    expect(result.confirmation).toBe("failed");
    expect(await db.select().from(marketingConsents)).toHaveLength(1);
    const [log] = await db.select().from(emailLog);
    expect(log?.status).toBe("failed");
  });

  it("ohne SMTP wird nur protokolliert", async () => {
    delete process.env.SMTP_HOST;
    const result = await recordConsent({ email: "e@example.com", source: "footer", locale: "it" });
    expect(result.confirmation).toBe("logged_only");
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it("widerruft alle Einwilligungen einer Adresse per Token, signiertem Token oder Adresse", async () => {
    const first = await recordConsent({ email: "f@example.com", source: "footer", locale: "it" });
    await confirmConsent(first.token);
    await recordConsent({ email: "F@example.com", source: "checkout", locale: "it" });
    expect(await withdrawConsent({ token: first.token })).toEqual({ withdrawn: 2 });
    expect(await findValidConsent("f@example.com")).toBeNull();
    expect(await withdrawConsent({ token: first.token })).toEqual({ withdrawn: 0 });

    const id = await confirmedConsent("g@example.com");
    const signed = signUnsubscribeToken(id);
    expect(verifyUnsubscribeToken(signed)).toBe(id);
    expect(verifyUnsubscribeToken(`${id}.manipuliert`)).toBeNull();
    expect(await withdrawConsent({ token: signed })).toEqual({ withdrawn: 1 });
    await expect(withdrawConsent({ token: `${id}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA` })).rejects.toBeInstanceOf(DomainError);

    await confirmedConsent("h@example.com");
    expect(await withdrawConsent({ email: "H@EXAMPLE.com" })).toEqual({ withdrawn: 1 });
    expect(await withdrawConsent({ email: "niemand@example.com" })).toEqual({ withdrawn: 0 });
  });

  it("Statistik ohne personenbezogene Daten", async () => {
    await confirmedConsent("s1@example.com");
    await confirmedConsent("s1@example.com");
    await confirmedConsent("s2@example.com");
    await recordConsent({ email: "s3@example.com", source: "checkout", locale: "it" });
    await confirmedConsent("s4@example.com");
    await withdrawConsent({ email: "s4@example.com" });
    const stats = await getConsentStats();
    expect(stats).toEqual({ activeEmails: 2, pendingEmails: 1, withdrawnLast30Days: 1, bySource: [{ source: "footer", emails: 2 }] });
  });
});

describe("Warenkorb-Erinnerungen", () => {
  const now = new Date("2026-12-02T12:00:00Z");

  async function abandonedCartFor(email: string, hoursAgo = 4): Promise<string> {
    const { variantIds } = await seedProduct(db, { variants: [{ priceCents: 1990, title: "Blu" }] });
    const userId = await seedUser(db, email);
    return seedCart(db, { userId, variantId: variantIds[0]!, quantity: 2, at: new Date(now.getTime() - hoursAgo * HOUR) });
  }

  it("sendet nichts, solange die Funktion ausgeschaltet ist", async () => {
    await confirmedConsent("kunde@example.com");
    await abandonedCartFor("kunde@example.com");
    mocks.sendMail.mockClear();
    expect(await runAbandonedCart(now)).toEqual({ sent: 0, skipped: 0 });
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it("nur mit bestaetigter Einwilligung, hoechstens zwei Stufen, mit Abmeldelink", async () => {
    await updateSettings({ marketing: { abandonedCartEnabled: true, abandonedCartDelayMinutes: 180 } });
    const cartId = await abandonedCartFor("kunde@example.com");
    await recordConsent({ email: "kunde@example.com", source: "checkout", locale: "it" }); // unbestaetigt
    mocks.sendMail.mockClear();
    expect(await runAbandonedCart(now)).toEqual({ sent: 0, skipped: 1 });

    const consentId = await confirmedConsent("kunde@example.com");
    mocks.sendMail.mockClear();
    expect(await runAbandonedCart(now)).toEqual({ sent: 1, skipped: 0 });
    const [mail] = sentMails();
    expect(mail?.text).toContain("2 × Lampada da tavolo – Blu (19,90");
    expect(mail?.headers).toMatchObject({ "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
    expect(mail?.headers["List-Unsubscribe"]).toMatch(/^<https:\/\/shop\.example\/it\/unsubscribe\/one-click\?token=/);
    const unsubscribeToken = linkFrom(mail!.text, "/unsubscribe");
    expect(verifyUnsubscribeToken(unsubscribeToken)).toBe(consentId);

    // Gleicher Lauf erneut: Stufe 2 erst nach 24 h.
    expect(await runAbandonedCart(now)).toEqual({ sent: 0, skipped: 0 });
    expect(await runAbandonedCart(new Date(now.getTime() + 25 * HOUR))).toEqual({ sent: 1, skipped: 0 });
    expect(await runAbandonedCart(new Date(now.getTime() + 60 * HOUR))).toEqual({ sent: 0, skipped: 0 });
    const notices = await db.select().from(abandonedCartNotices).where(eq(abandonedCartNotices.cartId, cartId));
    expect(notices.map((n) => n.stage).sort()).toEqual([1, 2]);
    expect((await getAbandonedCartStats(new Date(now.getTime() + 60 * HOUR))).last30Days).toEqual({ stage1: 1, stage2: 1 });
  });

  it("respektiert die Abmeldung", async () => {
    await updateSettings({ marketing: { abandonedCartEnabled: true } });
    await abandonedCartFor("weg@example.com");
    const id = await confirmedConsent("weg@example.com");
    await withdrawConsent({ token: signUnsubscribeToken(id) });
    mocks.sendMail.mockClear();
    expect(await runAbandonedCart(now)).toEqual({ sent: 0, skipped: 1 });
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it("nie nach einer Bestellung, nie zu frueh, nie fuer alte Warenkoerbe", async () => {
    await updateSettings({ marketing: { abandonedCartEnabled: true } });
    await confirmedConsent("bestellt@example.com");
    const ordered = await abandonedCartFor("bestellt@example.com");
    await seedOrder(db, { email: "bestellt@example.com", cartId: ordered, status: "paid" });

    await confirmedConsent("anderswo@example.com");
    await abandonedCartFor("anderswo@example.com");
    await seedOrder(db, { email: "anderswo@example.com", status: "paid", paidAt: new Date(now.getTime() - HOUR) });

    await confirmedConsent("frisch@example.com");
    await abandonedCartFor("frisch@example.com", 1);
    await confirmedConsent("alt@example.com");
    await abandonedCartFor("alt@example.com", 24 * 8);
    mocks.sendMail.mockClear();
    expect(await runAbandonedCart(now)).toEqual({ sent: 0, skipped: 2 });
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it("Gastwarenkorb: Adresse aus der stornierten Bestellung; Fehler beim Versand gibt die Stufe frei", async () => {
    await updateSettings({ marketing: { abandonedCartEnabled: true } });
    const { variantIds } = await seedProduct(db);
    const cartId = await seedCart(db, { variantId: variantIds[0]!, at: new Date(now.getTime() - 5 * HOUR) });
    await seedOrder(db, { email: "gast@example.com", cartId, status: "cancelled", paidAt: null });
    await confirmedConsent("gast@example.com", "de");
    mocks.sendMail.mockReset();
    mocks.sendMail.mockRejectedValueOnce(new Error("SMTP down"));
    expect(await runAbandonedCart(now)).toEqual({ sent: 0, skipped: 1 });
    expect(await db.select().from(abandonedCartNotices)).toHaveLength(0);
    mocks.sendMail.mockResolvedValue({});
    expect(await runAbandonedCart(now)).toEqual({ sent: 1, skipped: 0 });
    expect(sentMails()[1]?.subject).toContain("Warenkorb");
  });

  it("Job und wiederkehrende Aufgabe sind registriert; Einreihung je 15-Minuten-Fenster", () => {
    expect(listRegisteredJobTypes()).toContain("marketing.abandoned_cart");
    expect(abandonedCartDedupeKey(new Date("2026-12-02T10:07:00Z"))).toBe("marketing.abandoned_cart:2026-12-02T10:0");
    expect(abandonedCartDedupeKey(new Date("2026-12-02T10:14:59Z"))).toBe("marketing.abandoned_cart:2026-12-02T10:0");
    expect(abandonedCartDedupeKey(new Date("2026-12-02T10:15:00Z"))).toBe("marketing.abandoned_cart:2026-12-02T10:1");
  });
});

describe("Kampagnen", () => {
  async function discount(code: string): Promise<string> {
    const [row] = await db.insert(discountCodes).values({ code, type: "percent", value: 1000 }).returning({ id: discountCodes.id });
    return row!.id;
  }

  const base = { channel: "email" as const, status: "active" as const, startsAt: null, endsAt: null, budgetCents: 50000, notes: null };

  it("legt an, aendert und listet Kampagnen; prueft Rabattcode und Zeitraum", async () => {
    const discountCodeId = await discount("WINTER10");
    const created = await createCampaign({ ...base, name: "Winter", discountCodeId }, null);
    expect(created).toMatchObject({ name: "Winter", discountCode: "WINTER10", budgetCents: 50000 });
    await expect(createCampaign({ ...base, name: "X", discountCodeId: "00000000-0000-4000-8000-000000000000" }, null)).rejects.toMatchObject({ code: "discount_not_found" });
    await expect(
      createCampaign({ ...base, name: "X", discountCodeId: null, startsAt: new Date("2026-12-10"), endsAt: new Date("2026-12-01") }, null),
    ).rejects.toThrow();
    const updated = await updateCampaign(created.id, { ...base, name: "Winter 2026", status: "ended", discountCodeId: null });
    expect(updated).toMatchObject({ name: "Winter 2026", status: "ended", discountCode: null });
    expect((await listCampaigns({ status: "ended" })).map((c) => c.name)).toEqual(["Winter 2026"]);
    expect(await listCampaigns({ status: "draft" })).toEqual([]);
    await expect(updateCampaign("00000000-0000-4000-8000-000000000000", { ...base, name: "Y", discountCodeId: null })).rejects.toMatchObject({ code: "campaign_not_found" });
  });

  it("wertet nur bezahlte Bestellungen mit dem Rabattcode im Zeitraum aus", async () => {
    const discountCodeId = await discount("SPRING");
    const campaign = await createCampaign(
      { ...base, name: "Fruehling", discountCodeId, startsAt: new Date("2026-03-01T00:00:00Z"), endsAt: new Date("2026-03-31T23:59:59Z") },
      null,
    );
    const { productId } = await seedProduct(db);
    const item = { productId, name: "Lampada", quantity: 2, netCents: 4000, unitCostCents: 1200 };
    await seedOrder(db, { email: "a@x.it", discountCode: "spring", paidAt: new Date("2026-03-10T10:00:00Z"), totalCents: 4880, itemsNetCents: 4400, discountNetCents: 400, items: [item] });
    await seedOrder(db, { email: "b@x.it", discountCode: "SPRING", paidAt: new Date("2026-03-11T10:00:00Z"), status: "partially_refunded", totalCents: 2440, itemsNetCents: 2000, refundedCents: 500, items: [{ ...item, quantity: 1, netCents: 2000 }] });
    await seedOrder(db, { email: "c@x.it", discountCode: "SPRING", paidAt: new Date("2026-04-02T10:00:00Z"), items: [item] }); // ausserhalb
    await seedOrder(db, { email: "d@x.it", discountCode: "SPRING", paidAt: null, status: "pending_payment", items: [item] }); // unbezahlt
    await seedOrder(db, { email: "e@x.it", discountCode: "OTHER", paidAt: new Date("2026-03-12T10:00:00Z"), items: [item] });

    const perf = await getCampaignPerformance(campaign.id);
    expect(perf.sales).toEqual({ orders: 2, grossCents: 7320, refundedCents: 500, netRevenueCents: 6000, discountCents: 400 });
    expect(perf.products).toEqual([{ productId, name: "Lampada", quantity: 3, netCents: 6000, costCents: 3600, grossProfitCents: 2400 }]);

    const noCode = await createCampaign({ ...base, name: "Ohne Code", discountCodeId: null }, null);
    expect(await getCampaignPerformance(noCode.id)).toMatchObject({ sales: null, unknown: ["sales"] });

    const overall = await getMarketingPerformance({ from: new Date("2026-03-01T00:00:00Z"), to: new Date("2026-03-31T23:59:59Z") });
    expect(overall.byCode.map((r) => [r.code, r.orders, r.campaignNames])).toEqual([
      ["SPRING", 2, ["Fruehling"]],
      ["OTHER", 1, []],
    ]);
    expect(overall.topProducts[0]).toMatchObject({ productId, quantity: 5 });
  });
});

describe("Textvorlagen (nur manuelle Veroeffentlichung)", () => {
  const data = {
    name: "Lampada da tavolo",
    description: "<p>Lampada LED dimmerabile con braccio regolabile. Luce calda.</p>",
    brand: "Acme Light",
    categoryName: "Casa e giardino",
    minPriceCents: 2990,
    multiplePrices: true,
    url: "https://shop.example/it/product/lampada",
  };

  it("erzeugt Texte nur aus Produktdaten", () => {
    const fb = renderDraft("facebook", "it", data);
    expect(fb.kind).toBe("social");
    expect(fb.body).toBe(
      "Lampada da tavolo\n\nLampada LED dimmerabile con braccio regolabile.\n\nMarca: Acme Light\nA partire da 29,90 €\nScopri il prodotto: https://shop.example/it/product/lampada\n\n#acmeLight #casaEGiardino",
    );
    const ig = renderDraft("instagram", "de", { ...data, multiplePrices: false, brand: null, categoryName: null });
    expect(ig.body).not.toContain("https://");
    expect(ig.body).toContain("Link zum Produkt in der Bio.");
    expect(ig.body).not.toContain("#");
    const tt = renderDraft("tiktok", "en", data);
    expect(tt.kind).toBe("video_script");
    expect(tt.body.split("\n")[0]).toBe("Hook (0–3 s): Meet Lampada da tavolo.");
  });

  it("legt Entwuerfe an; Freigabe und Vermerk 'manuell veroeffentlicht' in fester Reihenfolge", async () => {
    const categoryId = await seedCategory(db, "Casa");
    const { productId } = await seedProduct(db, { categoryId, variants: [{ priceCents: 2990 }, { priceCents: 3990 }] });
    const ids = await generateContentDrafts({ productId, locale: "it", platforms: ["instagram", "tiktok"], campaignId: null }, null);
    expect(ids).toHaveLength(2);
    const page = await listContentDrafts({ status: "draft" });
    expect(page.total).toBe(2);
    expect(page.items[0]?.productName).toBe("Lampada da tavolo");

    const id = ids[0]!;
    await expect(markContentPublishedManually(id)).rejects.toMatchObject({ code: "invalid_input" });
    const actor = await seedUser(db, "redaktion@example.com");
    expect((await approveContentDraft(id, actor)).status).toBe("approved");
    const edited = await updateContentDraft(id, { title: "Neu", body: "Neuer Text" });
    expect(edited).toMatchObject({ status: "draft", approvedBy: null, body: "Neuer Text" });
    await approveContentDraft(id, actor);
    const published = await markContentPublishedManually(id);
    expect(published.status).toBe("published_manually");
    expect(published.publishedAt).toBeInstanceOf(Date);
    await expect(updateContentDraft(id, { title: null, body: "x" })).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("verweigert Vorlagen fuer unveroeffentlichte oder unbekannte Produkte", async () => {
    const { productId } = await seedProduct(db, { status: "draft" });
    await expect(generateContentDrafts({ productId, locale: "it", platforms: ["facebook"], campaignId: null }, null)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      generateContentDrafts({ productId: "00000000-0000-4000-8000-000000000000", locale: "it", platforms: ["facebook"], campaignId: null }, null),
    ).rejects.toMatchObject({ code: "product_not_found" });
    const active = await seedProduct(db);
    await expect(generateContentDrafts({ productId: active.productId, locale: "de", platforms: ["facebook"], campaignId: null }, null)).rejects.toMatchObject({ code: "invalid_input" });
  });
});
