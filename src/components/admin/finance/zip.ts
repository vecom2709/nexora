/**
 * ZIP-Archiv ohne Kompression ("stored", Methode 0) nach PKWARE APPNOTE 6.3.x - ohne Zusatzbibliothek.
 * Aufbau: je Datei [Local File Header + Name + Daten], danach das Central Directory und der
 * End-of-Central-Directory-Eintrag. Dateinamen sind UTF-8 (General Purpose Bit 11).
 * Kein ZIP64: hoechstens 65.535 Dateien und 4 GiB je Feld - fuer XML-Exporte mehr als genug.
 */

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_END = 0x06054b50;
const FLAG_UTF8 = 0x0800;
const VERSION_NEEDED = 10; // 1.0: stored, keine Verzeichnisse, kein ZIP64
const VERSION_MADE_BY = 20; // oberes Byte 0 = MS-DOS/FAT-Attribute
const LOCAL_HEADER_SIZE = 30;
const CENTRAL_HEADER_SIZE = 46;
const END_SIZE = 22;
const MAX_U16 = 0xffff;
const MAX_U32 = 0xffffffff;

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 (IEEE 802.3, Polynom 0xEDB88320), wie von ZIP, gzip und PNG verwendet. */
export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = (CRC_TABLE[(crc ^ (data[i] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export type ZipEntry = {
  /** Pfad im Archiv mit "/" als Trenner, z. B. "IT01234567890_00001.xml". */
  name: string;
  data: Uint8Array;
  /** Aenderungszeit; Standard: Zeitpunkt der Erzeugung. */
  modified?: Date;
};

export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZipError";
  }
}

/** MS-DOS-Zeitstempel (2-Sekunden-Aufloesung, 1980 bis 2107) aus den UTC-Feldern des Datums. */
export function dosDateTime(date: Date): { time: number; date: number } {
  const early = date.getUTCFullYear() < 1980;
  const year = Math.min(Math.max(date.getUTCFullYear(), 1980), 2107);
  const month = early ? 1 : date.getUTCMonth() + 1;
  const day = early ? 1 : date.getUTCDate();
  const hours = early ? 0 : date.getUTCHours();
  const minutes = early ? 0 : date.getUTCMinutes();
  const seconds = early ? 0 : date.getUTCSeconds();
  return {
    time: ((hours << 11) | (minutes << 5) | (seconds >> 1)) & 0xffff,
    date: (((year - 1980) << 9) | (month << 5) | day) & 0xffff,
  };
}

/** Prueft einen Archivpfad: relativ, ohne "..", ohne Steuerzeichen, ohne Backslash und Laufwerksangabe. */
export function assertSafeEntryName(name: string): void {
  if (name.length === 0) throw new ZipError("Leerer Dateiname im Archiv.");
  if (name.startsWith("/") || name.includes("\\") || /^[a-zA-Z]:/.test(name)) throw new ZipError(`Unzulaessiger Archivpfad: ${name}`);
  for (let i = 0; i < name.length; i++) {
    const code = name.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) throw new ZipError("Steuerzeichen im Dateinamen.");
  }
  if (name.endsWith("/")) throw new ZipError(`Verzeichniseintraege werden nicht unterstuetzt: ${name}`);
  for (const part of name.split("/")) {
    if (part === "" || part === "." || part === "..") throw new ZipError(`Unzulaessiger Archivpfad: ${name}`);
  }
}

/** Erzeugt das Archiv. Wirft ZipError bei doppelten oder unzulaessigen Namen und bei Ueberschreitung der Grenzen. */
export function buildZip(entries: ZipEntry[], now: Date = new Date()): Uint8Array {
  if (entries.length > MAX_U16) throw new ZipError("Zu viele Dateien fuer ein ZIP ohne ZIP64.");
  const encoder = new TextEncoder();
  const seen = new Set<string>();
  const prepared = entries.map((entry) => {
    assertSafeEntryName(entry.name);
    if (seen.has(entry.name)) throw new ZipError(`Doppelter Dateiname im Archiv: ${entry.name}`);
    seen.add(entry.name);
    const name = encoder.encode(entry.name);
    if (name.length > MAX_U16) throw new ZipError("Dateiname zu lang.");
    if (entry.data.length > MAX_U32) throw new ZipError("Datei zu gross fuer ein ZIP ohne ZIP64.");
    return { name, data: entry.data, crc: crc32(entry.data), stamp: dosDateTime(entry.modified ?? now) };
  });

  const localSize = prepared.reduce((sum, e) => sum + LOCAL_HEADER_SIZE + e.name.length + e.data.length, 0);
  const centralSize = prepared.reduce((sum, e) => sum + CENTRAL_HEADER_SIZE + e.name.length, 0);
  if (localSize > MAX_U32 || localSize + centralSize > MAX_U32) throw new ZipError("Archiv zu gross fuer ein ZIP ohne ZIP64.");

  const out = new Uint8Array(localSize + centralSize + END_SIZE);
  const view = new DataView(out.buffer);
  const offsets: number[] = [];
  let pos = 0;

  for (const e of prepared) {
    offsets.push(pos);
    view.setUint32(pos, SIG_LOCAL, true);
    view.setUint16(pos + 4, VERSION_NEEDED, true);
    view.setUint16(pos + 6, FLAG_UTF8, true);
    view.setUint16(pos + 8, 0, true); // Methode: stored
    view.setUint16(pos + 10, e.stamp.time, true);
    view.setUint16(pos + 12, e.stamp.date, true);
    view.setUint32(pos + 14, e.crc, true);
    view.setUint32(pos + 18, e.data.length, true); // komprimierte Groesse = Groesse
    view.setUint32(pos + 22, e.data.length, true);
    view.setUint16(pos + 26, e.name.length, true);
    view.setUint16(pos + 28, 0, true); // kein Extrafeld
    out.set(e.name, pos + LOCAL_HEADER_SIZE);
    out.set(e.data, pos + LOCAL_HEADER_SIZE + e.name.length);
    pos += LOCAL_HEADER_SIZE + e.name.length + e.data.length;
  }

  const centralOffset = pos;
  prepared.forEach((e, index) => {
    view.setUint32(pos, SIG_CENTRAL, true);
    view.setUint16(pos + 4, VERSION_MADE_BY, true);
    view.setUint16(pos + 6, VERSION_NEEDED, true);
    view.setUint16(pos + 8, FLAG_UTF8, true);
    view.setUint16(pos + 10, 0, true);
    view.setUint16(pos + 12, e.stamp.time, true);
    view.setUint16(pos + 14, e.stamp.date, true);
    view.setUint32(pos + 16, e.crc, true);
    view.setUint32(pos + 20, e.data.length, true);
    view.setUint32(pos + 24, e.data.length, true);
    view.setUint16(pos + 28, e.name.length, true);
    view.setUint16(pos + 30, 0, true); // Extrafeld
    view.setUint16(pos + 32, 0, true); // Kommentar
    view.setUint16(pos + 34, 0, true); // Datentraeger
    view.setUint16(pos + 36, 0, true); // interne Attribute
    view.setUint32(pos + 38, 0, true); // externe Attribute
    view.setUint32(pos + 42, offsets[index] ?? 0, true);
    out.set(e.name, pos + CENTRAL_HEADER_SIZE);
    pos += CENTRAL_HEADER_SIZE + e.name.length;
  });

  view.setUint32(pos, SIG_END, true);
  view.setUint16(pos + 4, 0, true); // dieser Datentraeger
  view.setUint16(pos + 6, 0, true); // Datentraeger mit dem Verzeichnis
  view.setUint16(pos + 8, prepared.length, true);
  view.setUint16(pos + 10, prepared.length, true);
  view.setUint32(pos + 12, centralSize, true);
  view.setUint32(pos + 16, centralOffset, true);
  view.setUint16(pos + 20, 0, true); // kein Archivkommentar
  return out;
}

export type ZipReadEntry = { name: string; data: Uint8Array; crc32: number; method: number; utf8: boolean };

/**
 * Liest ein mit "stored" geschriebenes Archiv wieder ein (Gegenprobe im Test und Selbstpruefung vor dem Versand):
 * sucht den End-of-Central-Directory-Eintrag, folgt dem Central Directory zu den lokalen Headern und
 * prueft Signaturen, Groessen und die CRC-32 jeder Datei.
 */
export function readZip(bytes: Uint8Array): ZipReadEntry[] {
  if (bytes.length < END_SIZE) throw new ZipError("Kein ZIP-Archiv: zu kurz.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  // Der Archivkommentar ist hoechstens 65.535 Byte lang; von hinten nach der Signatur suchen.
  for (let i = bytes.length - END_SIZE; i >= Math.max(0, bytes.length - END_SIZE - MAX_U16); i--) {
    if (view.getUint32(i, true) === SIG_END && i + END_SIZE + view.getUint16(i + 20, true) === bytes.length) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new ZipError("Kein ZIP-Archiv: Verzeichnisende nicht gefunden.");
  const count = view.getUint16(end + 10, true);
  const centralSize = view.getUint32(end + 12, true);
  const centralOffset = view.getUint32(end + 16, true);
  if (view.getUint16(end + 8, true) !== count) throw new ZipError("Mehrteilige Archive werden nicht unterstuetzt.");
  if (centralOffset + centralSize !== end) throw new ZipError("Central Directory liegt nicht unmittelbar vor dem Verzeichnisende.");

  const decoder = new TextDecoder("utf-8", { fatal: true });
  const entries: ZipReadEntry[] = [];
  let pos = centralOffset;
  for (let i = 0; i < count; i++) {
    if (pos + CENTRAL_HEADER_SIZE > end || view.getUint32(pos, true) !== SIG_CENTRAL) throw new ZipError("Central Directory beschaedigt.");
    const flags = view.getUint16(pos + 8, true);
    const method = view.getUint16(pos + 10, true);
    const crc = view.getUint32(pos + 16, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const size = view.getUint32(pos + 24, true);
    const nameLength = view.getUint16(pos + 28, true);
    const extraLength = view.getUint16(pos + 30, true);
    const commentLength = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = decoder.decode(bytes.subarray(pos + CENTRAL_HEADER_SIZE, pos + CENTRAL_HEADER_SIZE + nameLength));
    if (method !== 0) throw new ZipError(`Kompressionsmethode ${method} wird nicht unterstuetzt (${name}).`);
    if (compressedSize !== size) throw new ZipError(`Groessenangaben widerspruechlich (${name}).`);

    if (localOffset + LOCAL_HEADER_SIZE > centralOffset || view.getUint32(localOffset, true) !== SIG_LOCAL) {
      throw new ZipError(`Lokaler Header fehlt (${name}).`);
    }
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const localName = decoder.decode(bytes.subarray(localOffset + LOCAL_HEADER_SIZE, localOffset + LOCAL_HEADER_SIZE + localNameLength));
    if (localName !== name) throw new ZipError(`Name im lokalen Header weicht ab (${name}).`);
    if (view.getUint32(localOffset + 14, true) !== crc || view.getUint32(localOffset + 22, true) !== size) {
      throw new ZipError(`Lokaler Header und Central Directory widersprechen sich (${name}).`);
    }
    const dataStart = localOffset + LOCAL_HEADER_SIZE + localNameLength + localExtraLength;
    if (dataStart + size > centralOffset) throw new ZipError(`Dateidaten reichen ueber das Verzeichnis hinaus (${name}).`);
    const data = bytes.slice(dataStart, dataStart + size);
    if (crc32(data) !== crc) throw new ZipError(`CRC-32 stimmt nicht (${name}).`);
    entries.push({ name, data, crc32: crc, method, utf8: (flags & FLAG_UTF8) !== 0 });
    pos += CENTRAL_HEADER_SIZE + nameLength + extraLength + commentLength;
  }
  if (pos !== end) throw new ZipError("Central Directory hat eine unerwartete Laenge.");
  return entries;
}
