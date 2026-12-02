import type { ReactNode } from "react";

/**
 * Bewusst leer: <html> und <body> liefern die beiden eigentlichen Wurzel-Layouts
 * src/app/[locale]/layout.tsx (Shop, lang je Sprache) und src/app/admin/layout.tsx (Verwaltung, lang="de").
 */
export default function RootLayout({ children }: { children: ReactNode }) {
  return children;
}
