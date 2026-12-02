import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

function Greeting({ name }: { name: string }) {
  return (
    <p className="greeting">
      Ciao <strong>{name}</strong>
    </p>
  );
}

describe("Vitest-Konfiguration", () => {
  it("uebersetzt JSX mit der automatischen Laufzeit (kein React-Import noetig)", () => {
    expect(renderToStaticMarkup(<Greeting name="Anna" />)).toBe('<p class="greeting">Ciao <strong>Anna</strong></p>');
  });

  it("laedt next-intl samt next/server-Import (server.deps.inline)", async () => {
    const intl = await import("next-intl");
    const routing = await import("next-intl/routing");
    const middleware = await import("next-intl/middleware");
    expect(typeof intl.useTranslations).toBe("function");
    expect(typeof routing.defineRouting).toBe("function");
    expect(typeof middleware.default).toBe("function");
  });
});
