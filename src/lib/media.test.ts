import { describe, expect, it } from "vitest";
import { isMediaName, isMediaUrl, mediaNameFromUrl, mediaUrl } from "./media";

const NAME = "0123456789abcdef0123456789abcdef.webp";

describe("Medien-Hilfsfunktionen", () => {
  it("akzeptiert nur zufaellige WebP-Namen", () => {
    expect(isMediaName(NAME)).toBe(true);
    expect(isMediaName("../etc/passwd")).toBe(false);
    expect(isMediaName("0123456789ABCDEF0123456789abcdef.webp")).toBe(false);
    expect(isMediaName(`${NAME}.png`)).toBe(false);
    expect(isMediaName("bild.webp")).toBe(false);
  });

  it("bildet Pfade hin und zurueck ab", () => {
    expect(mediaUrl(NAME)).toBe(`/media/${NAME}`);
    expect(mediaNameFromUrl(`/media/${NAME}`)).toBe(NAME);
    expect(isMediaUrl(`/media/${NAME}`)).toBe(true);
  });

  it("lehnt fremde oder manipulierte Pfade ab", () => {
    expect(mediaNameFromUrl(`/media/../${NAME}`)).toBeNull();
    expect(mediaNameFromUrl(`https://example.com/media/${NAME}`)).toBeNull();
    expect(isMediaUrl("/media/")).toBe(false);
  });
});
