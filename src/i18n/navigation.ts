import { createNavigation } from "next-intl/navigation";
import { routing } from "./routing";

/**
 * Sprachbewusste Navigation fuer den Shop. Pfade werden OHNE Sprachpraefix angegeben:
 * <Link href="/cart" /> fuehrt in der aktuellen Sprache zu /de/cart.
 * Die Verwaltung (/admin) nutzt next/link direkt.
 */
export const { Link, redirect, permanentRedirect, usePathname, useRouter, getPathname } = createNavigation(routing);
