import { describe, expect, it } from "vitest";
import { DomainError } from "@/server/contracts";
import { requestErrorContext, requestErrorDisposition } from "./request-error";

describe("onRequestError-Einordnung", () => {
  it("erwartete Fachfehler werden nicht protokolliert, andere als Warnung, technische als Fehler", () => {
    expect(requestErrorDisposition(new DomainError("forbidden"))).toEqual({ capture: false, level: "warning" });
    expect(requestErrorDisposition(new DomainError("unauthenticated")).capture).toBe(false);
    expect(requestErrorDisposition(new DomainError("invoice_insert_failed"))).toEqual({ capture: true, level: "warning" });
    expect(requestErrorDisposition(new TypeError("x"))).toEqual({ capture: true, level: "error" });
    expect(requestErrorDisposition("text")).toEqual({ capture: true, level: "error" });
  });

  it("Kontext ohne Abfrageteil und ohne Header", () => {
    const err = Object.assign(new Error("x"), { digest: "123" });
    const ctx = requestErrorContext(err, { path: "/de/account/orders/1?token=geheim#a", method: "GET" }, { routerKind: "App Router", routePath: "/[locale]/account", routeType: "render" });
    expect(ctx).toEqual({
      path: "/de/account/orders/1",
      method: "GET",
      routerKind: "App Router",
      routePath: "/[locale]/account",
      routeType: "render",
      renderSource: null,
      digest: "123",
    });
    expect(JSON.stringify(ctx)).not.toContain("geheim");
  });
});
