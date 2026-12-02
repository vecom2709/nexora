import type { MetadataRoute } from "next";
import { env } from "@/lib/env";
import { robotsDisallowedPaths } from "@/lib/ui/routes";

/** Zur Laufzeit erzeugen (wie sitemap.ts): APP_URL steht erst im Container fest, nicht beim Build des Images. */
export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  let host: string | undefined;
  try {
    host = new URL(env().APP_URL).origin;
  } catch {
    host = undefined;
  }
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: robotsDisallowedPaths() }],
    host,
  };
}
