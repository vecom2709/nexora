import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { DomainError } from "@/server/contracts";

const mocks = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup: mocks.lookup, default: { lookup: mocks.lookup } }));

import { assertPublicUrl, createPinnedLookup, feedTransport, fetchFeedText, pinnedRequest, type PinnedAddress } from "./safe-fetch";

const PUBLIC_V4 = "93.184.216.34";
const PUBLIC_V6 = "2606:2800:220:1:248:1893:25c8:1946";

async function expectDomainError(promise: Promise<unknown>, code: string): Promise<DomainError> {
  try {
    await promise;
  } catch (e) {
    expect(e).toBeInstanceOf(DomainError);
    expect((e as DomainError).code).toBe(code);
    return e as DomainError;
  }
  throw new Error(`DomainError(${code}) erwartet, aber kein Fehler geworfen`);
}

function lookupResult(addresses: readonly PinnedAddress[], options: { all?: boolean; family?: number } = {}) {
  return new Promise<{ err: Error | null; address: unknown; family: number | undefined }>((resolve) => {
    createPinnedLookup(addresses)("feed.example.com", options, (err, address, family) => resolve({ err, address, family }));
  });
}

beforeEach(() => {
  mocks.lookup.mockReset();
  mocks.lookup.mockResolvedValue([{ address: PUBLIC_V4, family: 4 }]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("assertPublicUrl liefert die gepruefte Adressliste", () => {
  it("gibt alle oeffentlichen Adressen mit Familie zurueck", async () => {
    mocks.lookup.mockResolvedValueOnce([
      { address: PUBLIC_V4, family: 4 },
      { address: PUBLIC_V6, family: 6 },
    ]);
    await expect(assertPublicUrl(new URL("https://feeds.example.com/feed.csv"))).resolves.toEqual([
      { address: PUBLIC_V4, family: 4 },
      { address: PUBLIC_V6, family: 6 },
    ]);
    expect(mocks.lookup).toHaveBeenCalledWith("feeds.example.com", { all: true, verbatim: true });
  });

  it("liefert fuer IP-Literale eine leere Liste (keine Aufloesung noetig) und lehnt private Literale ab", async () => {
    await expect(assertPublicUrl(new URL(`http://${PUBLIC_V4}/feed.csv`))).resolves.toEqual([]);
    await expectDomainError(assertPublicUrl(new URL("http://169.254.169.254/latest/meta-data/")), "feed_url_forbidden");
    expect(mocks.lookup).not.toHaveBeenCalled();
  });
});

describe("createPinnedLookup bindet den Verbindungsaufbau an die geprueften Adressen", () => {
  it("liefert die geprueften Adressen, ohne den Namen erneut aufzuloesen (Einzel- und Listenmodus)", async () => {
    const pinned: PinnedAddress[] = [
      { address: PUBLIC_V4, family: 4 },
      { address: PUBLIC_V6, family: 6 },
    ];
    const single = await lookupResult(pinned);
    expect(single.err).toBeNull();
    expect(single.address).toBe(PUBLIC_V4);
    expect(single.family).toBe(4);

    const all = await lookupResult(pinned, { all: true });
    expect(all.err).toBeNull();
    expect(all.address).toEqual(pinned);

    const onlyV6 = await lookupResult(pinned, { family: 6 });
    expect(onlyV6.address).toBe(PUBLIC_V6);
    expect(onlyV6.family).toBe(6);
    expect(mocks.lookup).not.toHaveBeenCalled();
  });

  it("bricht den Verbindungsaufbau mit feed_url_forbidden ab, wenn eine private Adresse auftaucht oder keine passt", async () => {
    for (const address of ["169.254.169.254", "10.0.0.5", "127.0.0.1", "fd00:ec2::254", "::ffff:192.168.1.10"]) {
      const result = await lookupResult([{ address, family: address.includes(":") ? 6 : 4 }], { all: true });
      expect(result.err).toBeInstanceOf(DomainError);
      expect((result.err as DomainError).code).toBe("feed_url_forbidden");
      expect((result.err as DomainError).details?.reason).toBe("private_address");
    }
    // Eine private Adresse in einer gemischten Liste reicht fuer die Ablehnung.
    const mixed = await lookupResult([
      { address: PUBLIC_V4, family: 4 },
      { address: "10.0.0.8", family: 4 },
    ]);
    expect((mixed.err as DomainError).code).toBe("feed_url_forbidden");
    // Keine Adresse der gewuenschten Familie: lieber abbrechen als neu aufloesen.
    const noFamily = await lookupResult([{ address: PUBLIC_V4, family: 4 }], { family: 6 });
    expect((noFamily.err as DomainError).code).toBe("feed_url_forbidden");
    const empty = await lookupResult([]);
    expect((empty.err as DomainError).code).toBe("feed_url_forbidden");
  });
});

describe("pinnedRequest (node:http mit gebundener Adresse)", () => {
  let server: Server;
  let port = 0;
  let connections = 0;
  let hang = false;

  beforeAll(async () => {
    server = createServer((req, res) => {
      connections += 1;
      if (hang) return;
      if (req.url === "/leer") {
        res.writeHead(204, { "x-test": "leer" });
        res.end();
        return;
      }
      if (req.url === "/fehler") {
        res.writeHead(500);
        res.end("oops");
        return;
      }
      res.writeHead(200, { "content-type": "text/csv; charset=utf-8", "set-cookie": ["a=1", "b=2"], "x-echo-auth": req.headers.authorization ?? "" });
      res.write("sku;preis\n");
      setTimeout(() => res.end("E-1;9,99\n"), 10);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    connections = 0;
    hang = false;
  });

  function init(extra: Partial<Parameters<typeof pinnedRequest>[1]> = {}): Parameters<typeof pinnedRequest>[1] {
    return { method: "GET", redirect: "manual", headers: {}, signal: new AbortController().signal, addresses: [], ...extra };
  }

  it("liefert Status, Header und gestreamten Body als Web-Response (IP-Literal, keine Aufloesung)", async () => {
    const res = await pinnedRequest(new URL(`http://127.0.0.1:${port}/feed.csv`), init({ headers: { authorization: "Basic abc" } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("x-echo-auth")).toBe("Basic abc");
    expect(res.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
    expect(await res.text()).toBe("sku;preis\nE-1;9,99\n");

    const empty = await pinnedRequest(new URL(`http://127.0.0.1:${port}/leer`), init());
    expect(empty.status).toBe(204);
    expect(empty.body).toBeNull();
    expect(empty.headers.get("x-test")).toBe("leer");

    const failed = await pinnedRequest(new URL(`http://127.0.0.1:${port}/fehler`), init());
    expect(failed.status).toBe(500);
    expect(await failed.text()).toBe("oops");
    expect(connections).toBe(3);
  });

  it("verbindet sich bei Hostnamen ausschliesslich mit den geprueften Adressen und verweigert private", async () => {
    // Simuliertes Rebinding: die zur Verbindung gelieferte Adresse ist privat -> kein Socket zum Server.
    const err = await expectDomainError(
      pinnedRequest(new URL(`http://rebind.example.test:${port}/feed.csv`), init({ addresses: [{ address: "127.0.0.1", family: 4 }] })),
      "feed_url_forbidden",
    );
    expect(err.details?.reason).toBe("private_address");
    expect(connections).toBe(0);
    // Ohne geprueften Adressen darf ein Hostname gar nicht verbunden werden.
    await expectDomainError(pinnedRequest(new URL(`http://rebind.example.test:${port}/feed.csv`), init({ addresses: [] })), "feed_url_forbidden");
    expect(connections).toBe(0);
  });

  it("bricht ueber das AbortSignal ab", async () => {
    hang = true;
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);
    await expect(pinnedRequest(new URL(`http://127.0.0.1:${port}/feed.csv`), init({ signal: controller.signal }))).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("fetchFeedText bindet die geprueften Adressen an den Abruf", () => {
  it("reicht genau die von assertPublicUrl geprueften Adressen an den Transport, ohne zweite Aufloesung", async () => {
    const request = vi.spyOn(feedTransport, "request").mockResolvedValue(new Response("sku\nA\n", { status: 200 }));
    // DNS-Rebinding-Versuch: eine zweite Aufloesung wuerde auf die Metadaten-Adresse zeigen.
    mocks.lookup.mockReset();
    mocks.lookup.mockResolvedValueOnce([{ address: PUBLIC_V4, family: 4 }]).mockResolvedValue([{ address: "169.254.169.254", family: 4 }]);
    const ok = await fetchFeedText("https://feed.evil.example/feed.csv");
    expect(ok.text).toBe("sku\nA\n");
    expect(mocks.lookup).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(1);
    const [url, init] = request.mock.calls[0] as [URL, Parameters<typeof pinnedRequest>[1]];
    expect(url.toString()).toBe("https://feed.evil.example/feed.csv");
    expect(init.addresses).toEqual([{ address: PUBLIC_V4, family: 4 }]);
    expect(init.redirect).toBe("manual");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    // Die vom Transport benutzte Aufloesung liefert nur die gepruefte Adresse.
    const viaSocket = await new Promise<unknown>((resolve) => createPinnedLookup(init.addresses)("feed.evil.example", { all: true }, (_e, a) => resolve(a)));
    expect(viaSocket).toEqual([{ address: PUBLIC_V4, family: 4 }]);
  });

  it("prueft jedes Weiterleitungsziel neu und bindet dessen Adressen", async () => {
    const request = vi
      .spyOn(feedTransport, "request")
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "https://cdn.example.org/feed.csv" } }))
      .mockResolvedValueOnce(new Response("sku\nB\n", { status: 200 }));
    mocks.lookup.mockReset();
    mocks.lookup.mockResolvedValueOnce([{ address: PUBLIC_V4, family: 4 }]).mockResolvedValueOnce([{ address: PUBLIC_V6, family: 6 }]);
    const ok = await fetchFeedText("https://feeds.example.com/start.csv");
    expect(ok.finalUrl).toBe("https://cdn.example.org/feed.csv");
    expect(mocks.lookup).toHaveBeenNthCalledWith(2, "cdn.example.org", expect.anything());
    const second = request.mock.calls[1] as [URL, Parameters<typeof pinnedRequest>[1]];
    expect(second[1].addresses).toEqual([{ address: PUBLIC_V6, family: 6 }]);
  });

  it("meldet einen im Verbindungsaufbau erkannten Rebinding-Versuch als feed_url_forbidden", async () => {
    vi.spyOn(feedTransport, "request").mockImplementation((url, _init) =>
      // Transport verhaelt sich wie der echte Socket: die gebundene Aufloesung verweigert private Adressen.
      new Promise<Response>((_resolve, reject) =>
        createPinnedLookup([{ address: "10.0.0.5", family: 4 }])(url.hostname, { all: true }, (err) => reject(err ?? new Error("unerwartet"))),
      ),
    );
    const err = await expectDomainError(fetchFeedText("https://feed.evil.example/feed.csv"), "feed_url_forbidden");
    expect(err.details?.reason).toBe("private_address");
  });
});
