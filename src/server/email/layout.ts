/**
 * Gemeinsames Mail-Layout im OMLIVO-Stil. Templates beschreiben ihren Inhalt als Bloecke aus reinem Text;
 * HTML- und Textfassung entstehen daraus an genau einer Stelle - dort wird auch escaped.
 *
 * HTML: tabellenbasiert, alle Farben als Inline-Styles (Grundentwurf hell: Warm Ivory, Weiss, dunkles Gold,
 * schwarzer Markenkopf in Signature Gold). Mail-Programme mit Dunkelmodus erhalten ueber einen <style>-Block mit
 * @media (prefers-color-scheme: dark) die dunklen Farben (EMAIL_COLORS_DARK); Programme ohne <style>-
 * Unterstuetzung zeigen den hellen Entwurf. Keine Bilder, keine externen Schriften, kein Tracking.
 */

import { BRAND_NAME, BRAND_TAGLINE, isBrandName } from "@/components/brand/geometry";
import { EMAIL_COLORS as COLOR, EMAIL_COLORS_DARK as DARK } from "@/components/brand/palette";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Nur absolute http(s)-Adressen duerfen als Link in eine Mail. */
export function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2000) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export type Block =
  | { kind: "heading"; text: string }
  | { kind: "paragraph"; text: string }
  /** Kleiner, gedaempfter Hinweistext (Rechtliches, Erlaeuterungen). */
  | { kind: "note"; text: string }
  | { kind: "button"; label: string; url: string }
  /** Datentabelle; `numeric` = Spalten, die rechtsbuendig gesetzt werden. */
  | { kind: "table"; header: string[]; rows: string[][]; numeric?: number[] }
  /** Beschriftete Werte (Summen, Eckdaten); `strong` hebt die Zeile hervor. */
  | { kind: "pairs"; rows: { label: string; value: string; strong?: boolean }[] }
  | { kind: "lines"; title: string; lines: string[] }
  /** Vorformatierter Text (technische Meldungen). */
  | { kind: "pre"; text: string }
  /** Kleiner Hinweis mit eingebettetem Link (z. B. Abmeldelink in Werbemails). */
  | { kind: "link"; text: string; label: string; url: string };

export type LayoutInfo = {
  locale: string;
  shopName: string;
  /** Vorschautext im Posteingang. */
  preheader: string;
  /** Zeilen des Impressumsfusses (Firma, Partita IVA, Anschrift ...). */
  footerLines: string[];
};

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Helvetica,Arial,sans-serif";
const MONO = "Consolas,Menlo,'Courier New',monospace";

/**
 * Dunkelmodus fuer Mail-Programme, die <style> und prefers-color-scheme auswerten (Apple Mail, iOS, Outlook
 * fuer Mac, Thunderbird ...). [data-ogsc] deckt Outlook.com/Outlook-App ab, die eigene Attribute setzen.
 */
function darkStyles(): string {
  const rules = (prefix: string) =>
    [
      `${prefix}.nx-page{background:${DARK.page}!important}`,
      `${prefix}.nx-card{background:${DARK.card}!important;border-color:${DARK.line}!important}`,
      `${prefix}.nx-text{color:${DARK.text}!important}`,
      `${prefix}.nx-muted{color:${DARK.muted}!important}`,
      `${prefix}.nx-line{border-color:${DARK.line}!important}`,
      `${prefix}.nx-btn{background:${DARK.accent}!important}`,
      `${prefix}.nx-btn a{color:${DARK.accentText}!important}`,
      `${prefix}.nx-mark{background:${DARK.brand}!important;color:${DARK.brandText}!important}`,
      `${prefix}.nx-code{background:${DARK.codeBackground}!important;color:${DARK.text}!important}`,
    ].join("");
  return `<style>
:root{color-scheme:light dark;supported-color-schemes:light dark}
@media (prefers-color-scheme: dark){${rules("")}}
${rules("[data-ogsc] ")}
@media only screen and (max-width:620px){.nx-card{padding:24px 18px 8px!important}}
</style>`;
}

function nl2br(text: string): string {
  return escapeHtml(text).replace(/\r?\n/g, "<br>");
}

const TEXT = `class="nx-text"`;
const MUTED = `class="nx-muted"`;

function blockToHtml(block: Block): string {
  switch (block.kind) {
    case "heading":
      return `<h1 ${TEXT} style="margin:0 0 18px;font-family:${FONT};font-size:24px;line-height:1.3;font-weight:600;letter-spacing:-0.01em;color:${COLOR.text};">${escapeHtml(block.text)}</h1>`;
    case "paragraph":
      return `<p ${TEXT} style="margin:0 0 18px;font-size:15px;line-height:1.65;color:${COLOR.text};">${nl2br(block.text)}</p>`;
    case "note":
      return `<p ${MUTED} style="margin:0 0 18px;font-size:13px;line-height:1.6;color:${COLOR.muted};">${nl2br(block.text)}</p>`;
    case "button": {
      const href = escapeHtml(block.url);
      return (
        `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:10px 0 14px;"><tr>` +
        `<td class="nx-btn" style="border-radius:8px;background:${COLOR.accent};">` +
        `<a href="${href}" style="display:inline-block;padding:13px 26px;font-family:${FONT};font-size:15px;font-weight:600;line-height:1.2;color:${COLOR.accentText};text-decoration:none;border-radius:8px;">${escapeHtml(block.label)}</a>` +
        `</td></tr></table>` +
        `<p ${MUTED} style="margin:0 0 18px;font-size:12px;line-height:1.5;color:${COLOR.muted};word-break:break-all;">${href}</p>`
      );
    }
    case "table": {
      const numeric = new Set(block.numeric ?? []);
      const align = (i: number) => (numeric.has(i) ? "right" : "left");
      const head = block.header
        .map(
          (h, i) =>
            `<th align="${align(i)}" class="nx-muted nx-line" style="padding:8px 6px;border-bottom:1px solid ${COLOR.line};font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.08em;color:${COLOR.muted};">${escapeHtml(h)}</th>`,
        )
        .join("");
      const body = block.rows
        .map(
          (row) =>
            `<tr>${row
              .map(
                (cell, i) =>
                  `<td align="${align(i)}" valign="top" class="nx-text nx-line" style="padding:12px 6px;border-bottom:1px solid ${COLOR.line};font-size:14px;line-height:1.5;color:${COLOR.text};${numeric.has(i) ? "white-space:nowrap;" : ""}">${nl2br(cell)}</td>`,
              )
              .join("")}</tr>`,
        )
        .join("");
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px;border-collapse:collapse;"><tr>${head}</tr>${body}</table>`;
    }
    case "pairs": {
      const rows = block.rows
        .map((row) => {
          const weight = row.strong ? "font-weight:600;font-size:16px;" : "font-size:14px;";
          const labelClass = row.strong ? "nx-text" : "nx-muted";
          const border = row.strong ? `border-top:1px solid ${COLOR.line};` : "";
          return (
            `<tr><td class="${labelClass} nx-line" style="padding:6px 6px;${border}${weight}line-height:1.5;color:${row.strong ? COLOR.text : COLOR.muted};">${escapeHtml(row.label)}</td>` +
            `<td align="right" class="nx-text nx-line" style="padding:6px 6px;${border}${weight}line-height:1.5;color:${COLOR.text};white-space:nowrap;">${escapeHtml(row.value)}</td></tr>`
          );
        })
        .join("");
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px;border-collapse:collapse;">${rows}</table>`;
    }
    case "lines":
      return (
        `<p ${MUTED} style="margin:0 0 6px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.08em;color:${COLOR.muted};">${escapeHtml(block.title)}</p>` +
        `<p ${TEXT} style="margin:0 0 18px;font-size:14px;line-height:1.6;color:${COLOR.text};">${block.lines.map(escapeHtml).join("<br>")}</p>`
      );
    case "link":
      return `<p ${MUTED} style="margin:0 0 18px;font-size:13px;line-height:1.6;color:${COLOR.muted};">${nl2br(block.text)} <a href="${escapeHtml(block.url)}" style="color:${COLOR.muted};text-decoration:underline;">${escapeHtml(block.label)}</a></p>`;
    case "pre":
      return `<pre class="nx-code" style="margin:0 0 18px;padding:14px;background:${COLOR.codeBackground};border-radius:8px;font-family:${MONO};font-size:13px;line-height:1.5;color:${COLOR.text};white-space:pre-wrap;word-break:break-word;">${escapeHtml(block.text)}</pre>`;
  }
}

/**
 * Markenkopf (Text statt Bild - Bilder werden von vielen Programmen blockiert). Fuer OMLIVO: schwarzes Band mit
 * goldenem, breit gesetztem Schriftzug und dem Slogan wie im Shop. Sonst Initiale und Shopname.
 */
function brandHeader(shopName: string): string {
  const name = shopName.trim() || BRAND_NAME;
  if (isBrandName(name)) {
    return (
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>` +
      `<td class="nx-mark" align="center" style="padding:22px 16px 20px;border-radius:12px;background:${COLOR.brand};font-family:${FONT};">` +
      `<div style="font-size:24px;font-weight:600;line-height:1.1;letter-spacing:.34em;margin-right:-.34em;color:${COLOR.brandText};">${BRAND_NAME}</div>` +
      `<div style="padding-top:8px;font-size:9px;font-weight:500;line-height:1.2;letter-spacing:.42em;margin-right:-.42em;color:#A6A6A6;">${BRAND_TAGLINE}</div>` +
      `</td></tr></table>`
    );
  }
  const initial = escapeHtml((Array.from(name)[0] ?? "O").toUpperCase());
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>` +
    `<td class="nx-mark" width="34" height="34" align="center" valign="middle" style="width:34px;height:34px;border-radius:9px;background:${COLOR.brand};color:${COLOR.brandText};font-family:${FONT};font-size:17px;font-weight:700;line-height:34px;">${initial}</td>` +
    `<td ${TEXT} style="padding-left:12px;font-family:${FONT};font-size:19px;font-weight:600;letter-spacing:-0.01em;line-height:1.2;color:${COLOR.text};">${escapeHtml(name)}</td>` +
    `</tr></table>`
  );
}

export function renderHtml(blocks: Block[], info: LayoutInfo): string {
  const content = blocks.map(blockToHtml).join("\n");
  const footer = info.footerLines.map(escapeHtml).join("<br>");
  return `<!DOCTYPE html>
<html lang="${escapeHtml(info.locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(info.shopName)}</title>
${darkStyles()}
</head>
<body class="nx-page" style="margin:0;padding:0;background:${COLOR.page};font-family:${FONT};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(info.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="nx-page" style="background:${COLOR.page};">
<tr><td align="center" style="padding:32px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">
<tr><td style="padding:0 8px 20px;">${brandHeader(info.shopName)}</td></tr>
<tr><td class="nx-card" style="padding:36px 32px 14px;background:${COLOR.card};border:1px solid ${COLOR.line};border-radius:14px;font-family:${FONT};">
${content}
</td></tr>
<tr><td ${MUTED} style="padding:22px 8px 0;font-family:${FONT};font-size:12px;line-height:1.7;color:${COLOR.muted};">${footer}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

function blockToText(block: Block): string {
  switch (block.kind) {
    case "heading":
      return `${block.text}\n${"=".repeat(Math.min(block.text.length, 60))}`;
    case "paragraph":
    case "note":
    case "pre":
      return block.text;
    case "button":
      return `${block.label}:\n${block.url}`;
    case "table":
      return block.rows
        .map((row) => row.map((cell, i) => `${block.header[i] ?? ""}: ${cell.replace(/\r?\n/g, " / ")}`).join("\n"))
        .join("\n\n");
    case "pairs":
      return block.rows.map((row) => `${row.label}: ${row.value}`).join("\n");
    case "lines":
      return [`${block.title}:`, ...block.lines].join("\n");
    case "link":
      return `${block.text}\n${block.label}: ${block.url}`;
  }
}

export function renderText(blocks: Block[], info: LayoutInfo): string {
  const body = blocks.map(blockToText).join("\n\n");
  return `${body}\n\n-- \n${info.footerLines.join("\n")}\n`;
}
