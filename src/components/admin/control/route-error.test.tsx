import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarketingRouteError } from "@/components/admin/marketing/route-error";
import { RouteError } from "@/components/admin/ops/route-error";
import { RouteErrorI18n } from "@/components/admin/ops/system/route-error-i18n";
import { ControlRouteError, FORBIDDEN_DIGEST_PREFIX, isForbiddenRouteError } from "./route-error";

// So kommt ein Server-Component-Fehler im Produktions-Build an: allgemeine Meldung, nur der digest bleibt.
const PROD_MESSAGE =
  "An error occurred in the Server Components render. The specific message is omitted in production builds to avoid leaking sensitive details.";
const prodForbidden = Object.assign(new Error(PROD_MESSAGE), { digest: `${FORBIDDEN_DIGEST_PREFIX};a1b2c3` });
const prodOther = Object.assign(new Error(PROD_MESSAGE), { digest: "1234567890" });
const noop = () => {};

describe("Fehlergrenzen erkennen fehlende Berechtigung auch im Produktions-Build", () => {
  it("erkennt die Kennung im digest, nicht aber einen gewoehnlichen Fehler", () => {
    expect(isForbiddenRouteError(prodForbidden)).toBe(true);
    expect(isForbiddenRouteError(prodOther)).toBe(false);
    expect(isForbiddenRouteError(new Error("Keine Berechtigung fuer diese Aktion."))).toBe(true);
    expect(isForbiddenRouteError(null)).toBe(false);
  });

  it("ControlRouteError meldet 'Keine Berechtigung' ohne Wiederholen-Knopf", () => {
    const markup = renderToStaticMarkup(<ControlRouteError error={prodForbidden} retry={noop} />);
    expect(markup).toContain("Keine Berechtigung");
    expect(markup).not.toContain("Erneut versuchen");
    const other = renderToStaticMarkup(<ControlRouteError error={prodOther} retry={noop} />);
    expect(other).toContain("Die Seite konnte nicht geladen werden");
    expect(other).toContain("Erneut versuchen");
  });

  it("MarketingRouteError und RouteErrorI18n zeigen den Berechtigungstext ohne Wiederholen-Knopf", () => {
    const marketing = renderToStaticMarkup(<MarketingRouteError error={prodForbidden} retry={noop} />);
    expect(marketing).toContain("fehlt Ihnen die Berechtigung");
    expect(marketing).not.toContain("Erneut versuchen");
    const i18n = renderToStaticMarkup(<RouteErrorI18n error={prodForbidden} retry={noop} />);
    expect(i18n).toContain("fehlt Ihnen die Berechtigung");
    expect(i18n).not.toContain("Erneut versuchen");
  });

  it("RouteError (Bereiche) meldet fehlende Berechtigung", () => {
    const markup = renderToStaticMarkup(<RouteError error={prodForbidden} retry={noop} area="Lieferanten" />);
    expect(markup).toContain("keine Berechtigung");
    expect(markup).not.toContain("Erneut versuchen");
  });
});
