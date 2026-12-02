import "server-only";
import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp, { type Metadata, type OutputInfo } from "sharp";
import { DomainError } from "@/server/contracts";
import { MEDIA_MAX_EDGE, isMediaName, mediaUrl } from "@/lib/media";

/**
 * Medienbibliothek: eigene Bilder des Shops (Startseite, Kategorien) auf dem eigenen Server.
 * Ablage im Ordner MEDIA_DIR (Docker: Volume "media" unter /app/media), ohne fremden Dienst.
 *
 * Jeder Upload wird mit sharp neu kodiert (WebP, EXIF-Drehung angewendet, Metadaten wie GPS entfernt,
 * hoechstens MEDIA_MAX_EDGE Pixel). Damit wird nie die Originaldatei ausgeliefert - auch keine
 * eingeschleusten Inhalte, die sich nur als Bild ausgeben.
 */

export type MediaItem = {
  name: string;
  url: string;
  bytes: number;
  width: number | null;
  height: number | null;
  createdAt: Date;
};

/** Eingangsformate, die angenommen werden (sharp-Formatnamen). */
const ACCEPTED_FORMATS = new Set(["jpeg", "png", "webp", "avif", "heif", "tiff", "gif"]);

/** Schutz vor "Dekompressionsbomben": hoechstens ~60 Megapixel im Original. */
const MAX_INPUT_PIXELS = 60_000_000;

export function mediaDir(): string {
  return path.resolve(process.env.MEDIA_DIR?.trim() || path.join(process.cwd(), "media"));
}

function fileOf(name: string): string {
  if (!isMediaName(name)) throw new DomainError("media_not_found");
  return path.join(mediaDir(), name);
}

/** Rechnet ein hochgeladenes Bild um und speichert es. Wirft DomainError("media_invalid_image"). */
export async function saveImage(input: Uint8Array): Promise<MediaItem> {
  let meta: Metadata;
  try {
    meta = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  } catch {
    throw new DomainError("media_invalid_image", "Die Datei ist kein lesbares Bild (erlaubt: JPG, PNG, WebP, AVIF, HEIC).");
  }
  if (!meta.format || !ACCEPTED_FORMATS.has(meta.format)) {
    throw new DomainError("media_invalid_image", "Dieses Bildformat wird nicht unterstützt (erlaubt: JPG, PNG, WebP, AVIF, HEIC).");
  }

  let output: { data: Buffer; info: OutputInfo };
  try {
    output = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, animated: false })
      .rotate()
      .resize({ width: MEDIA_MAX_EDGE, height: MEDIA_MAX_EDGE, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 84, effort: 5 })
      .toBuffer({ resolveWithObject: true });
  } catch {
    throw new DomainError("media_invalid_image", "Das Bild konnte nicht verarbeitet werden.");
  }

  const dir = mediaDir();
  await mkdir(dir, { recursive: true });
  const name = `${randomBytes(16).toString("hex")}.webp`;
  const target = path.join(dir, name);
  // Erst vollstaendig schreiben, dann umbenennen: nie eine halbe Datei unter dem endgueltigen Namen.
  const temp = `${target}.tmp`;
  await writeFile(temp, output.data, { mode: 0o644 });
  await rename(temp, target);

  return {
    name,
    url: mediaUrl(name),
    bytes: output.info.size,
    width: output.info.width,
    height: output.info.height,
    createdAt: new Date(),
  };
}

/** Alle gespeicherten Bilder, neueste zuerst. Fehlt der Ordner, ist die Liste leer. */
export async function listMedia(): Promise<MediaItem[]> {
  const dir = mediaDir();
  let names: string[];
  try {
    names = (await readdir(dir)).filter(isMediaName);
  } catch {
    return [];
  }
  const items = await Promise.all(
    names.map(async (name): Promise<MediaItem | null> => {
      try {
        const file = path.join(dir, name);
        const [info, meta] = await Promise.all([stat(file), sharp(file).metadata().catch(() => null)]);
        return { name, url: mediaUrl(name), bytes: info.size, width: meta?.width ?? null, height: meta?.height ?? null, createdAt: info.mtime };
      } catch {
        return null;
      }
    }),
  );
  return items.filter((item): item is MediaItem => item !== null).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

export async function mediaExists(name: string): Promise<boolean> {
  if (!isMediaName(name)) return false;
  try {
    return (await stat(path.join(mediaDir(), name))).isFile();
  } catch {
    return false;
  }
}

/** Dateiinhalt fuer die Auslieferung; null, wenn es die Datei nicht gibt. */
export async function readMedia(name: string): Promise<Buffer | null> {
  if (!isMediaName(name)) return null;
  try {
    return await readFile(path.join(mediaDir(), name));
  } catch {
    return null;
  }
}

export async function deleteMedia(name: string): Promise<void> {
  try {
    await unlink(fileOf(name));
  } catch (error) {
    if (error instanceof DomainError) throw error;
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new DomainError("media_not_found");
    throw error;
  }
}
