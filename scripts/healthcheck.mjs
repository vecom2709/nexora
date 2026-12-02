#!/usr/bin/env node
/**
 * Prueft, ob der Shop antwortet und seine Datenbank erreicht: GET /api/health muss {"status":"ok"} liefern.
 *
 *   node scripts/healthcheck.mjs                     -> http://127.0.0.1:$PORT/api/health (PORT Standard 3000)
 *   node scripts/healthcheck.mjs https://shop.example.com
 *   HEALTHCHECK_URL=https://shop.example.com/api/health node scripts/healthcheck.mjs
 *
 *   --quiet   keine Ausgabe, nur der Rueckgabewert
 *   --alive   gilt schon als Erfolg, wenn unter der Adresse ein Server die Verbindung annimmt - auch wenn er
 *             nicht (rechtzeitig) antwortet: Ein beschaeftigter Shop (PGlite blockiert die Ereignisschleife) laeuft
 *             trotzdem. "Nicht erreichbar" (1) nur, wenn keine Verbindung zustande kommt (abgewiesen, Host oder
 *             Name unbekannt, Zeitueberschreitung VOR dem Verbindungsaufbau). Damit pruefen scripts/backup.sh und
 *             scripts/restore.sh, ob der Shop wirklich gestoppt ist.
 *
 * Endet mit 0 (gesund bzw. erreichbar) oder 1. Wird vom Docker-HEALTHCHECK benutzt.
 * Bewusst ohne Abhaengigkeiten und mit node:http statt fetch: so bleibt keine offene Verbindung zurueck und der
 * Prozess endet von selbst (ein erzwungenes process.exit direkt nach fetch stuerzt unter Windows ab).
 */
import http from "node:http";
import https from "node:https";

const TIMEOUT_MS = Number.parseInt(process.env.HEALTHCHECK_TIMEOUT_MS ?? "", 10) || 4000;
const MAX_BODY_BYTES = 4096;
const quiet = process.argv.includes("--quiet");
const aliveOnly = process.argv.includes("--alive");

function resolveTarget() {
  const arg = process.argv.slice(2).find((value) => !value.startsWith("--"));
  const raw = arg ?? process.env.HEALTHCHECK_URL ?? `http://127.0.0.1:${process.env.PORT || "3000"}`;
  const url = new URL(raw);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Nur http(s)-Adressen sind erlaubt.");
  if (url.pathname === "/" || url.pathname === "") url.pathname = "/api/health";
  return url;
}

/**
 * --alive: Erfolg, sobald die TCP-Verbindung steht. Die Anfrage wird dann abgebrochen; eine spaetere
 * Zeitueberschreitung oder ein Verbindungsabbruch aendert am Ergebnis nichts mehr.
 */
function probeAlive(url) {
  return new Promise((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    let settled = false;
    const succeed = () => {
      if (settled) return;
      settled = true;
      resolve({ status: 0, body: "" });
      req.destroy();
    };
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    const req = client.request(url, { method: "GET", agent: false, headers: { connection: "close" } }, (res) => {
      res.resume();
      succeed();
    });
    req.on("socket", (socket) => {
      if (!socket.connecting) succeed();
      else socket.once("connect", succeed);
    });
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error("Zeitueberschreitung beim Verbindungsaufbau")));
    req.on("error", fail);
    req.end();
  });
}

/** Eine einzelne Anfrage ohne Verbindungswiederverwendung; liefert Status und (gekuerzten) Antworttext. */
function request(url) {
  if (aliveOnly) return probeAlive(url);
  return new Promise((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    const req = client.request(
      url,
      { method: "GET", agent: false, headers: { accept: "application/json", connection: "close" } },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          if (body.length < MAX_BODY_BYTES) body += chunk;
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error("Zeitueberschreitung")));
    req.on("error", reject);
    req.end();
  });
}

async function main() {
  const { status, body } = await request(resolveTarget());
  if (aliveOnly) return;
  if (status !== 200) throw new Error(`HTTP ${status}`);
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new Error("unerwartete Antwort");
  }
  if (parsed?.status !== "ok") throw new Error("unerwartete Antwort");
}

main().then(
  () => {
    if (!quiet) console.log(aliveOnly ? "erreichbar" : "ok");
    process.exitCode = 0;
  },
  (err) => {
    const reason = err instanceof Error ? err.message || err.name : String(err);
    if (!quiet) console.error(`${aliveOnly ? "nicht erreichbar" : "nicht gesund"}: ${reason}`);
    process.exitCode = 1;
  },
);
