/**
 * Buendelt die Betriebsskripte (scripts/*.ts) zu eigenstaendigen ES-Modulen, damit sie im
 * Laufzeit-Image mit reinem "node" starten - ohne tsx, ohne TypeScript, ohne vollstaendiges node_modules.
 *
 *   node deploy/docker/bundle-scripts.mjs [Zielordner]      (Standard: .next/ops)
 *
 * - "server-only" wird ueber die Bedingung "react-server" schon beim Buendeln auf das leere Modul aufgeloest.
 * - Die Pakete aus serverExternalPackages (next.config.ts) bleiben extern; Next legt sie beim
 *   standalone-Build nach .next/standalone/node_modules, von dort laedt sie auch das Buendel.
 * - esbuild ist keine direkte Abhaengigkeit des Projekts, kommt aber ueber tsx mit (siehe docs/INSTALLATION.md).
 */
import { readdirSync, mkdirSync } from "node:fs";
import path from "node:path";
import { build } from "esbuild";

const root = process.cwd();
const outdir = path.resolve(root, process.argv[2] ?? ".next/ops");
const scriptsDir = path.join(root, "scripts");

const entryPoints = readdirSync(scriptsDir)
  .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts") && !name.endsWith(".d.ts"))
  .map((name) => path.join(scriptsDir, name));

if (entryPoints.length === 0) {
  console.error("Keine Skripte unter scripts/*.ts gefunden.");
  process.exit(1);
}

mkdirSync(outdir, { recursive: true });

const result = await build({
  entryPoints,
  outdir,
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  outExtension: { ".js": ".mjs" },
  conditions: ["react-server"],
  tsconfig: path.join(root, "tsconfig.json"),
  // Muss mit serverExternalPackages in next.config.ts uebereinstimmen.
  external: ["@electric-sql/pglite", "pg", "pg-native", "pdf-lib", "nodemailer"],
  // Gebuendelte CommonJS-Pakete rufen require() auf und lesen __dirname/__filename (z. B. @next/env);
  // in ES-Modulen gibt es beides nicht, deshalb stellt der Banner sie bereit.
  banner: {
    js: [
      'import { createRequire as __opsCreateRequire } from "node:module";',
      'import { fileURLToPath as __opsFileURLToPath } from "node:url";',
      'import { dirname as __opsDirname } from "node:path";',
      "const require = __opsCreateRequire(import.meta.url);",
      "const __filename = __opsFileURLToPath(import.meta.url);",
      "const __dirname = __opsDirname(__filename);",
    ].join("\n"),
  },
  legalComments: "none",
  logLevel: "warning",
  metafile: true,
});

for (const [file, info] of Object.entries(result.metafile.outputs)) {
  console.log(`${path.relative(root, path.resolve(root, file))}  ${(info.bytes / 1024).toFixed(0)} kB`);
}
