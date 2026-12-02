import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  {
    rules: {
      // Projektregel: kein any.
      "@typescript-eslint/no-explicit-any": "error",
      // Unbenutztes ist ein Fehler; bewusst ignorierte Werte beginnen mit "_".
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      // Produktbilder kommen von beliebigen https-Hosts; next/image ist dafuer konfiguriert und Pflicht.
      "@next/next/no-img-element": "error",
      // Im Shop die sprachbewusste Link-Komponente verwenden, nie <a> fuer interne Seiten.
      "@next/next/no-html-link-for-pages": "off",
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "coverage/**", "drizzle/**", ".data/**", "storage/**", "next-env.d.ts"]),
]);
