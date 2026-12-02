import { revalidatePath } from "next/cache";
import { OPS_ACTION, jsonResult, readUpload } from "@/components/admin/ops/server-helpers";
import { MEDIA_UPLOAD_MAX_BYTES } from "@/lib/media";
import { runAction } from "@/lib/ui/action";
import { assertSameOrigin, audit, rateLimit, requirePermission } from "@/server/auth";
import { saveImage } from "@/server/media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export type MediaUploadResult = { name: string; url: string; width: number | null; height: number | null; bytes: number };

/**
 * Bild in die Medienbibliothek hochladen. Route Handler statt Server Action, damit die Groesse vor dem Einlesen
 * geprueft wird. Das Bild wird serverseitig neu kodiert (siehe saveImage).
 */
export async function POST(request: Request): Promise<Response> {
  const result = await runAction<MediaUploadResult>(async () => {
    assertSameOrigin(request);
    const actor = await requirePermission("settings.write");
    await rateLimit(`media-upload:${actor.id}`, 60, 3600);
    const { file } = await readUpload(request, MEDIA_UPLOAD_MAX_BYTES);
    const item = await saveImage(new Uint8Array(await file.arrayBuffer()));
    await audit({
      action: "media.uploaded",
      entity: "media",
      entityId: item.name,
      data: { fileName: file.name.slice(0, 200), originalBytes: file.size, bytes: item.bytes, width: item.width, height: item.height },
      actor,
    });
    revalidatePath("/admin/settings/storefront");
    return { name: item.name, url: item.url, width: item.width, height: item.height, bytes: item.bytes };
  }, OPS_ACTION);
  return jsonResult(result);
}
