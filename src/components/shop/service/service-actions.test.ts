import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Gast-Anfrage (createGuestTicketAction): Der Zugangslink mit Token darf nur per Mail an die angegebene
 * Adresse gehen, nie an den Absender des Formulars (Weiterleitung/Antwort). Eine nicht passende
 * Bestellnummer verraet nichts (kein Feldfehler), das Ticket entsteht ohne Bestellbezug.
 */

const state = vi.hoisted(() => ({
  redirects: [] as string[],
  created: [] as Record<string, unknown>[],
  orderMatch: null as string | null,
}));

vi.mock("next/navigation", () => {
  class RedirectSignal extends Error {}
  return {
    redirect: (url: string) => {
      state.redirects.push(url);
      throw new RedirectSignal(url);
    },
    notFound: () => {
      throw new RedirectSignal("not-found");
    },
    unstable_rethrow: (error: unknown) => {
      if (error instanceof RedirectSignal) throw error;
    },
  };
});
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/server/auth", () => ({
  getClientIp: async () => "203.0.113.5",
  rateLimit: async () => undefined,
  requireUserOrRedirect: async () => {
    throw new Error("nicht erwartet");
  },
  getCurrentUser: async () => null,
  requireUser: async () => {
    throw new Error("nicht erwartet");
  },
}));
vi.mock("@/server/auth/audit", () => ({ writeAudit: async () => undefined }));
vi.mock("@/server/reviews", () => ({ submitReview: async () => ({ reviewId: "x", status: "pending" }) }));
vi.mock("@/server/wishlist", () => ({ removeFromWishlist: async () => undefined }));
vi.mock("@/server/service", () => ({
  TICKET_TYPES: ["question", "complaint", "delivery", "return", "payment", "other"],
  RETURN_REASONS: ["withdrawal", "defect", "damaged", "wrong_item", "not_as_described", "other"],
  addCustomerReply: async () => ({ ticketId: "t", messageId: "m" }),
  createReturnRequest: async () => ({ returnRequestId: "r", number: "R-2026-000001" }),
  findOrderIdByNumberAndEmail: async () => state.orderMatch,
  createTicket: async (input: Record<string, unknown>) => {
    state.created.push(input);
    return { ticketId: "00000000-0000-4000-8000-000000000001", number: "T-2026-000042", accessToken: "geheimer-zugangstoken-0123456789abcdef" };
  },
}));

import { createGuestTicketAction } from "./service-actions";

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries({ locale: "de", website: "", type: "delivery", subject: "Wo ist mein Paket?", message: "Bitte Tracking", ...values })) {
    data.set(name, value);
  }
  return data;
}

beforeEach(() => {
  state.redirects.length = 0;
  state.created.length = 0;
  state.orderMatch = null;
});

describe("createGuestTicketAction", () => {
  it("gibt dem Absender nur die Ticketnummer, nie den Zugriffstoken (auch bei passender Bestellung)", async () => {
    state.orderMatch = "11111111-1111-4111-8111-111111111111";
    const result = await createGuestTicketAction(null, form({ email: "opfer@example.com", orderNumber: "O-2026-000123" }));
    expect(result).toEqual({ ok: true, data: { number: "T-2026-000042" } });
    expect(state.redirects).toEqual([]);
    expect(JSON.stringify(result)).not.toContain("geheimer-zugangstoken");
    expect(state.created[0]).toMatchObject({ email: "opfer@example.com", orderId: state.orderMatch });
  });

  it("nicht passende Bestellnummer: kein Feldfehler (kein Orakel), Ticket ohne Bestellbezug", async () => {
    const result = await createGuestTicketAction(null, form({ email: "jemand@example.com", orderNumber: "O-2026-000999" }));
    expect(result).toEqual({ ok: true, data: { number: "T-2026-000042" } });
    expect(state.created[0]).toMatchObject({ email: "jemand@example.com", orderId: null });
  });
});
