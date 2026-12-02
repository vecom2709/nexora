import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LockKeyhole, ShieldCheck } from "lucide-react";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { loadOr } from "@/lib/ui/server";
import { getCurrentUser } from "@/server/auth";
import { getSettings } from "@/server/settings";
import { LoginForm, TotpForm } from "./login-form";
import { isBackofficeRole } from "@/lib/permissions";

export const metadata: Metadata = { title: "Anmeldung" };

export default async function AdminLoginPage() {
  // Liest das Sitzungs-Cookie: die Seite ist dadurch dynamisch und wird nie zwischengespeichert.
  const user = await loadOr("Sitzung", getCurrentUser, null);
  const isStaff = user !== null && isBackofficeRole(user.role);
  if (isStaff && (!user.mfaEnabled || user.mfaVerified)) redirect(ADMIN_ROUTES.dashboard);

  // Mitarbeiter mit aktivem zweiten Faktor, der in dieser Sitzung noch fehlt.
  const needsCode = isStaff;
  const shopName = await loadOr("Einstellungen", async () => (await getSettings()).shop.name, "NEXORA");
  const Icon = needsCode ? ShieldCheck : LockKeyhole;

  return (
    <div className="animate-fade-in rounded-2xl border border-border bg-surface p-6 shadow-md sm:p-8">
      <div className="mb-6 flex flex-col items-center gap-3 text-center">
        <span aria-hidden="true" className="flex size-12 items-center justify-center rounded-full bg-accent-soft text-accent">
          <Icon className="size-6" />
        </span>
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium tracking-eyebrow text-subtle uppercase">{shopName} · Verwaltung</p>
          <h1 className="text-xl leading-tight font-semibold tracking-tight text-foreground">
            {needsCode ? "Zwei-Faktor-Bestätigung" : "Anmelden"}
          </h1>
          <p className="text-sm text-muted-foreground">
            {needsCode
              ? "Ihr Konto ist zusätzlich geschützt. Bitte bestätigen Sie die Anmeldung mit einem Code."
              : "Zugang nur für Mitarbeiterinnen und Mitarbeiter."}
          </p>
        </div>
      </div>
      {needsCode ? <TotpForm /> : <LoginForm />}
    </div>
  );
}
