import "server-only";
import { lookup } from "node:dns/promises";
import type { LookupAddress, LookupOptions } from "node:dns";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { DomainError } from "@/server/contracts";

export const FEED_TIMEOUT_MS = 60_000;
export const FEED_MAX_BYTES = 50 * 1024 * 1024;
export const FEED_MAX_REDIRECTS = 3;

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

function inV4Range(n: number, base: string, bits: number): boolean {
  const b = ipv4ToInt(base);
  if (b === null) return false;
  const size = 2 ** (32 - bits);
  return n >= b && n < b + size;
}

/** Nicht oeffentlich routbare IPv4-Bereiche (privat, Loopback, Link-Local inkl. Metadaten, CGNAT, reserviert). */
const BLOCKED_V4: [string, number][] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

function isBlockedV4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  if (n === null) return true;
  return BLOCKED_V4.some(([base, bits]) => inV4Range(n, base, bits));
}

/** Zerlegt eine IPv6-Adresse in acht 16-Bit-Gruppen (inkl. "::" und eingebetteter IPv4-Schreibweise). */
function expandV6(input: string): number[] | null {
  let ip = input.toLowerCase();
  const zone = ip.indexOf("%");
  if (zone >= 0) ip = ip.slice(0, zone);
  const lastColon = ip.lastIndexOf(":");
  const tail = ip.slice(lastColon + 1);
  if (tail.includes(".")) {
    const n = ipv4ToInt(tail);
    if (n === null) return null;
    ip = `${ip.slice(0, lastColon + 1)}${Math.floor(n / 65536).toString(16)}:${(n % 65536).toString(16)}`;
  }
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const toGroups = (s: string) => (s === "" ? [] : s.split(":").map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : Number.NaN)));
  const head = toGroups(halves[0] ?? "");
  const rest = halves.length === 2 ? toGroups(halves[1] ?? "") : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 1) return null;
  const groups = [...head, ...Array<number>(halves.length === 2 ? missing : 0).fill(0), ...rest];
  if (groups.length !== 8 || groups.some((g) => Number.isNaN(g))) return null;
  return groups;
}

function isBlockedV6(ip: string): boolean {
  const g = expandV6(ip);
  if (!g) return true;
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = g;
  const embedded = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  const leadingZero = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;
  // ::, ::1, IPv4-kompatibel (::a.b.c.d) und IPv4-gemappt (::ffff:a.b.c.d)
  if (leadingZero && (g5 === 0 || g5 === 0xffff)) return isBlockedV4(embedded(g6, g7));
  // NAT64 (64:ff9b::/96 und 64:ff9b:1::/48)
  if (g0 === 0x64 && g1 === 0xff9b) return g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 ? isBlockedV4(embedded(g6, g7)) : true;
  // 6to4: eingebettete IPv4 pruefen
  if (g0 === 0x2002) return isBlockedV4(embedded(g1, g2));
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 Unique Local (inkl. fd00:ec2::254)
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 Link-Local
  if ((g0 & 0xffc0) === 0xfec0) return true; // fec0::/10 Site-Local (veraltet)
  if ((g0 & 0xff00) === 0xff00) return true; // Multicast
  if (g0 === 0x2001 && g1 === 0x0db8) return true; // Dokumentation
  if (g0 === 0x2001 && g1 === 0) return true; // Teredo
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true; // Discard
  return false;
}

/** true, wenn die Adresse nicht ins oeffentliche Internet zeigt (oder nicht lesbar ist). */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address.includes("%") ? address.slice(0, address.indexOf("%")) : address);
  if (family === 4) return isBlockedV4(address);
  if (family === 6) return isBlockedV6(address);
  return true;
}

/** Eine geprueft oeffentliche Adresse, an die der Verbindungsaufbau gebunden wird. */
export type PinnedAddress = { address: string; family: 4 | 6 };

function privateAddressError(host: string): DomainError {
  return new DomainError("feed_url_forbidden", `Hostname ${host} zeigt auf eine nicht oeffentliche Adresse`, {
    reason: "private_address",
    host,
  });
}

/**
 * SSRF-Schutz: nur http/https, keine Zugangsdaten in der URL, und saemtliche Adressen,
 * auf die der Hostname aufloest, muessen oeffentlich sein.
 *
 * Liefert die gepruefte Adressliste zurueck. fetchFeedText() reicht genau diese Liste an den
 * Verbindungsaufbau weiter (siehe createPinnedLookup), damit zwischen Pruefung und Verbindung
 * keine zweite, vom Angreifer veraenderbare Namensaufloesung stattfindet (DNS-Rebinding).
 * Fuer IP-Literale ist die Liste leer: Node verbindet sich ohne Aufloesung direkt mit dem Literal.
 */
export async function assertPublicUrl(url: URL): Promise<PinnedAddress[]> {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new DomainError("feed_url_forbidden", `Nur http/https erlaubt (erhalten: ${url.protocol})`, { reason: "protocol" });
  }
  if (url.username !== "" || url.password !== "") {
    throw new DomainError("feed_url_forbidden", "Zugangsdaten gehoeren nicht in die URL, sondern in die verschluesselten Zugangsdaten", {
      reason: "credentials_in_url",
    });
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "") throw new DomainError("feed_url_forbidden", "Hostname fehlt", { reason: "host" });
  if (isIP(host) !== 0) {
    if (isBlockedAddress(host)) {
      throw new DomainError("feed_url_forbidden", `Adresse ${host} ist nicht oeffentlich erreichbar`, { reason: "private_address", host });
    }
    return [];
  }
  let addresses: { address: string; family: number }[];
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch (e) {
    throw new DomainError("feed_host_unresolved", `Hostname ${host} nicht aufloesbar: ${e instanceof Error ? e.message : String(e)}`, { host });
  }
  if (addresses.length === 0) throw new DomainError("feed_host_unresolved", `Hostname ${host} nicht aufloesbar`, { host });
  const pinned: PinnedAddress[] = [];
  for (const a of addresses) {
    if (isBlockedAddress(a.address)) throw privateAddressError(host);
    const family = a.family === 6 || isIP(a.address) === 6 ? 6 : 4;
    pinned.push({ address: a.address, family });
  }
  return pinned;
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/**
 * Namensaufloesung fuer den Verbindungsaufbau (Option `lookup` von net/http/https): loest nichts
 * neu auf, sondern liefert ausschliesslich die vorab geprueften Adressen und prueft sie dabei ein
 * zweites Mal. So verbindet sich der Socket garantiert nur mit einer gepruefter Adresse.
 */
export function createPinnedLookup(addresses: readonly PinnedAddress[]) {
  return (hostname: string, options: LookupOptions, callback: LookupCallback): void => {
    const wantedFamily = typeof options.family === "number" ? options.family : 0;
    const usable = addresses.filter((a) => wantedFamily === 0 || a.family === wantedFamily);
    if (usable.length === 0 || usable.some((a) => isBlockedAddress(a.address))) {
      callback(privateAddressError(hostname), "", undefined);
      return;
    }
    if (options.all) {
      callback(null, usable.map((a) => ({ address: a.address, family: a.family })));
      return;
    }
    const first = usable[0] as PinnedAddress;
    callback(null, first.address, first.family);
  };
}

/** HTTP-Statuscodes, zu denen laut Fetch-Standard kein Body gehoert. */
const NULL_BODY_STATUS = new Set([101, 103, 204, 205, 304]);

function toResponse(res: IncomingMessage): Response {
  const status = res.statusCode ?? 0;
  if (status < 200 || status > 599) {
    res.destroy();
    throw new DomainError("feed_http_error", `Feed-Abruf fehlgeschlagen (HTTP ${status})`, { status });
  }
  const headers = new Headers();
  for (const [name, value] of Object.entries(res.headers)) {
    if (Array.isArray(value)) for (const v of value) headers.append(name, v);
    else if (value !== undefined) headers.set(name, value);
  }
  let body: ReadableStream<Uint8Array> | null = null;
  if (NULL_BODY_STATUS.has(status)) res.resume();
  else body = Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>;
  return new Response(body, { status, headers });
}

export type PinnedRequestInit = {
  method: "GET";
  /** Weiterleitungen folgt fetchFeedText() selbst, nach erneuter Pruefung des Ziels. */
  redirect: "manual";
  headers: Record<string, string>;
  signal: AbortSignal;
  /** Von assertPublicUrl() geprueft; leer bei IP-Literalen in der URL. */
  addresses: readonly PinnedAddress[];
};

/**
 * Fuehrt den HTTP(S)-Abruf ueber node:http/https aus und bindet den Verbindungsaufbau an die
 * geprueften Adressen. SNI und Host-Header bleiben auf dem Hostnamen der URL. Die Antwort wird
 * als Web-Response mit gestreamtem Body geliefert, damit das Groessenlimit beim Lesen greift.
 */
export function pinnedRequest(url: URL, init: PinnedRequestInit): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    const doRequest = url.protocol === "https:" ? httpsRequest : httpRequest;
    const req = doRequest(
      url,
      {
        method: init.method,
        headers: init.headers,
        signal: init.signal,
        lookup: createPinnedLookup(init.addresses),
        // Kein Verbindungs-Pool: jeder Abruf baut seine Verbindung ueber die gepruefte Adressliste auf.
        agent: false,
      },
      (res) => {
        try {
          resolve(toResponse(res));
        } catch (e) {
          reject(e);
        }
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/** Austauschbarer Transport (Tests ersetzen `request`); Standard ist der gebundene Abruf. */
export const feedTransport: { request: (url: URL, init: PinnedRequestInit) => Promise<Response> } = { request: pinnedRequest };

function charsetFromContentType(contentType: string | null): string | null {
  const m = /charset\s*=\s*"?([^\s;"]+)/i.exec(contentType ?? "");
  return m?.[1] ?? null;
}

/** Dekodiert den Feed: Charset aus Header bzw. XML-Deklaration, sonst UTF-8 mit Rueckfall auf Windows-1252. */
export function decodeFeedBytes(bytes: Uint8Array, contentType: string | null): string {
  const hasUtf8Bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  let charset = hasUtf8Bom ? "utf-8" : charsetFromContentType(contentType);
  if (!charset) {
    const head = new TextDecoder("latin1").decode(bytes.subarray(0, 200));
    charset = /^\s*<\?xml[^>]*encoding\s*=\s*["']([^"']+)["']/i.exec(head)?.[1] ?? null;
  }
  if (charset) {
    try {
      return new TextDecoder(charset).decode(bytes);
    } catch {
      // unbekannte Charset-Angabe: weiter mit der automatischen Erkennung
    }
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

async function readLimited(res: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw new DomainError("feed_too_large", `Feed ist groesser als ${Math.floor(maxBytes / (1024 * 1024))} MB`, { maxBytes });
  }
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new DomainError("feed_too_large", `Feed ist groesser als ${Math.floor(maxBytes / (1024 * 1024))} MB`, { maxBytes });
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export type FetchFeedOptions = {
  /** Zusaetzliche Header (z. B. Authorization); werden nur an den urspruenglichen Ursprung gesendet. */
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
};

/**
 * Laedt einen Feed als Text. Weiterleitungen werden manuell verfolgt (max. 3) und jedes Ziel
 * erneut gegen den SSRF-Schutz geprueft. Die geprueften Adressen werden an den Verbindungsaufbau
 * gebunden (kein DNS-Rebinding). Zeit- und Groessenlimit gelten fuer den gesamten Abruf.
 */
export async function fetchFeedText(rawUrl: string, options: FetchFeedOptions = {}): Promise<{ text: string; contentType: string | null; finalUrl: string }> {
  const timeoutMs = options.timeoutMs ?? FEED_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? FEED_MAX_BYTES;
  let current: URL;
  try {
    current = new URL(rawUrl);
  } catch {
    throw new DomainError("feed_url_invalid", "Feed-URL ist ungueltig");
  }
  const origin = current.origin;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    for (let hop = 0; ; hop++) {
      const addresses = await assertPublicUrl(current);
      const headers: Record<string, string> = {
        accept: "text/csv, application/xml, text/xml, text/plain, */*;q=0.5",
        "user-agent": "feed-import/1.0",
        ...(current.origin === origin ? (options.headers ?? {}) : {}),
      };
      const res = await feedTransport.request(current, { method: "GET", redirect: "manual", signal: controller.signal, headers, addresses });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        await res.body?.cancel().catch(() => undefined);
        if (!location) throw new DomainError("feed_http_error", `Weiterleitung (HTTP ${res.status}) ohne Ziel`, { status: res.status });
        if (hop >= FEED_MAX_REDIRECTS) {
          throw new DomainError("feed_too_many_redirects", `Mehr als ${FEED_MAX_REDIRECTS} Weiterleitungen`);
        }
        try {
          current = new URL(location, current);
        } catch {
          throw new DomainError("feed_url_invalid", "Weiterleitungsziel ist ungueltig");
        }
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new DomainError("feed_http_error", `Feed-Abruf fehlgeschlagen (HTTP ${res.status})`, { status: res.status });
      }
      const contentType = res.headers.get("content-type");
      const bytes = await readLimited(res, maxBytes);
      return { text: decodeFeedBytes(bytes, contentType), contentType, finalUrl: current.toString() };
    }
  } catch (e) {
    if (e instanceof DomainError) throw e;
    if (controller.signal.aborted) {
      throw new DomainError("feed_timeout", `Feed-Abruf nach ${Math.round(timeoutMs / 1000)} s abgebrochen`);
    }
    throw new DomainError("feed_fetch_failed", `Feed-Abruf fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    clearTimeout(timer);
  }
}
