import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  // .tsx-Tests: tsconfig steht fuer Next auf einem JSX-Modus, den Vitest nicht selbst umsetzt; hier die automatische Laufzeit.
  oxc: { jsx: { runtime: "automatic", importSource: "react" } },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/stubs/server-only.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}", "tests/**/*.test.{ts,tsx}", "scripts/**/*.test.ts"],
    testTimeout: 30000,
    hookTimeout: 60000,
    pool: "forks",
    // next-intl importiert "next/server" ohne Dateiendung; inline verarbeitet loest Vite den Import auf.
    server: { deps: { inline: ["next-intl"] } },
  },
});
