import { ADMIN_ROUTES } from "@/lib/ui/routes";

/**
 * Pfade der Bereiche Betrieb, Sicherheit, Einrichtung und Benutzer.
 * @deprecated Direkt ADMIN_ROUTES aus "@/lib/ui/routes" verwenden. Bleibt als Verweis auf ADMIN_ROUTES (keine eigenen
 * Pfadwerte mehr), bis alle Aufrufer umgestellt sind.
 */
export const OPS_ROUTES = {
  errors: ADMIN_ROUTES.errors,
  system: ADMIN_ROUTES.system,
  backups: ADMIN_ROUTES.backups,
  security: ADMIN_ROUTES.security,
  setup: ADMIN_ROUTES.setup,
  users: ADMIN_ROUTES.users,
  automation: ADMIN_ROUTES.automation,
  auditLog: ADMIN_ROUTES.auditLog,
  settings: ADMIN_ROUTES.settings,
} as const;

const S = OPS_ROUTES.settings;

/** Reiter der Einstellungen (bestehende plus NEXORA-Bereiche). */
export const SETTINGS_TABS = {
  shop: S,
  storefront: `${S}/storefront`,
  company: `${S}/company`,
  tax: `${S}/tax`,
  vatRates: `${S}/vat-rates`,
  legal: `${S}/legal`,
  payment: `${S}/payment`,
  email: `${S}/email`,
  control: `${S}/control`,
  pricing: `${S}/pricing`,
  reserves: `${S}/reserves`,
  notifications: `${S}/notifications`,
  marketing: `${S}/marketing`,
  compliance: `${S}/compliance`,
  account: `${S}/account`,
} as const;

export type SettingsTabKey = keyof typeof SETTINGS_TABS;
export const SETTINGS_TAB_KEYS = Object.keys(SETTINGS_TABS) as SettingsTabKey[];
