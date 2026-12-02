/**
 * NUR FUER TESTS. Laedt .tsx-Komponenten in Vitest, obwohl tsconfig "jsx": "preserve" vorgibt
 * (das braucht Next, Vitest kann solche Dateien aber nicht selbst uebersetzen).
 * Die Dateien werden ueber Nodes Modul-Hooks mit dem TypeScript-Compiler nach CommonJS uebersetzt
 * und per require geladen - getestet wird also der echte Komponenten-Code.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import * as nodeModule from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = process.cwd();
const SRC = path.join(ROOT, "src");
const SERVER_ONLY_STUB = path.join(ROOT, "tests", "stubs", "server-only.ts");

function isFile(candidate: string): boolean {
  return existsSync(candidate) && statSync(candidate).isFile();
}

/** Dateiendung bzw. index-Datei ergaenzen, wie es der Bundler tut. */
function probe(base: string): string | null {
  if (isFile(base)) return base;
  for (const extension of [".ts", ".tsx", ".json"]) {
    if (isFile(base + extension)) return base + extension;
  }
  for (const extension of [".ts", ".tsx"]) {
    const index = path.join(base, `index${extension}`);
    if (isFile(index)) return index;
  }
  return null;
}

let installed = false;

/** Hooks einmal je Testprozess registrieren. false = Node-Version ohne module.registerHooks (Tests dann ueberspringen). */
export function installTsxLoader(): boolean {
  if (typeof nodeModule.registerHooks !== "function") return false;
  if (installed) return true;
  installed = true;

  nodeModule.registerHooks({
    resolve(specifier, context, nextResolve) {
      let target: string | null = null;
      if (specifier === "server-only") {
        target = SERVER_ONLY_STUB;
      } else if (specifier.startsWith("@/")) {
        target = probe(path.join(SRC, specifier.slice(2)));
      } else if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
        const parent = fileURLToPath(context.parentURL);
        // Nur Projektdateien; node_modules loest Node selbst auf.
        if (parent.startsWith(SRC)) target = probe(path.resolve(path.dirname(parent), specifier));
      }
      if (target) return { url: pathToFileURL(target).href, shortCircuit: true };
      // next-intl importiert "next/server" ohne Endung, was Node ausserhalb des Next-Bundlers nicht aufloest.
      return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context);
    },
    load(url, context, nextLoad) {
      if (url.startsWith("file:") && /\.tsx?$/.test(url) && !url.includes("/node_modules/")) {
        const file = fileURLToPath(url);
        const result = ts.transpileModule(readFileSync(file, "utf8"), {
          fileName: file,
          compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2022,
            jsx: ts.JsxEmit.ReactJSX,
            esModuleInterop: true,
          },
        });
        return { format: "commonjs", source: result.outputText, shortCircuit: true };
      }
      return nextLoad(url, context);
    },
  });
  return true;
}

const projectRequire = nodeModule.createRequire(path.join(ROOT, "package.json"));

/**
 * Projektmodul ausserhalb der Vite-Pipeline laden, z. B.
 * loadModule<typeof import("@/components/ui/field")>("src/components/ui/field.tsx").
 */
export function loadModule<T>(projectRelativePath: string): T {
  if (!installTsxLoader()) throw new Error("module.registerHooks fehlt (Node >= 22.15 noetig).");
  return projectRequire(path.join(ROOT, projectRelativePath)) as T;
}
