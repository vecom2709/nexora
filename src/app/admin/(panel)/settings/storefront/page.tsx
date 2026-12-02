import type { Metadata } from "next";
import { isNotNull } from "drizzle-orm";
import { pageSettingsAccess } from "@/components/admin/finance/page-guard";
import { Section } from "@/components/admin/finance/parts";
import { SettingsDenied, SettingsHeader, SettingsPanel } from "@/components/admin/setup/settings-nav";
import { MediaLibrary, MediaUploadForm, StorefrontForm, type MediaEntry } from "@/components/admin/storefront/storefront-forms";
import { getDb } from "@/db";
import { categories } from "@/db/schema";
import { LOCALE_NAMES } from "@/i18n/routing";
import { mediaNameFromUrl } from "@/lib/media";
import { listMedia } from "@/server/media";
import { getSettings } from "@/server/settings";
import { deleteMediaAction, updateStorefrontAction } from "./actions";

export const metadata: Metadata = { title: "Einstellungen – Startseite" };
export const dynamic = "force-dynamic";

export default async function StorefrontSettingsPage() {
  const { canWrite } = await pageSettingsAccess();
  if (!canWrite) return <SettingsDenied active="storefront" title="Startseite" />;

  const db = await getDb();
  const [settings, media, categoryImages] = await Promise.all([
    getSettings(),
    listMedia(),
    db.select({ imageUrl: categories.imageUrl, slug: categories.slug }).from(categories).where(isNotNull(categories.imageUrl)),
  ]);

  const items: MediaEntry[] = media.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() }));

  // Wo ein Bild verwendet wird (Hinweis in der Bibliothek; solche Bilder lassen sich nicht loeschen).
  const inUse: Record<string, string> = {};
  if (settings.storefront.hero.image) inUse[settings.storefront.hero.image] = "Startseite: Hintergrund";
  if (settings.storefront.brand.image) inUse[settings.storefront.brand.image] = "Startseite: Markenabschnitt";
  for (const row of categoryImages) {
    const name = row.imageUrl ? mediaNameFromUrl(row.imageUrl) : null;
    if (name && !inUse[name]) inUse[name] = `Kategorie: ${row.slug}`;
  }

  const locales = settings.shop.locales.map((code) => ({ code, label: LOCALE_NAMES[code] }));

  return (
    <>
      <SettingsHeader
        active="storefront"
        title="Startseite"
        description="Eigene Bilder für den Auftritt des Shops: Hintergrund hinter dem Logo, Markenabschnitt und Kategoriebilder. Die Bilder liegen auf Ihrem eigenen Server."
      />
      <div className="flex flex-col gap-8">
        <Section
          title="Medienbibliothek"
          description="Hochgeladene Bilder können auf der Startseite gewählt oder – über „Adresse kopieren“ – als Bild-URL einer Kategorie eingetragen werden. Bitte nur Bilder verwenden, an denen Sie die Nutzungsrechte haben."
        >
          <SettingsPanel className="flex flex-col gap-6">
            <MediaUploadForm />
            <MediaLibrary items={items} deleteAction={deleteMediaAction} inUse={inUse} />
          </SettingsPanel>
        </Section>

        <Section title="Gestaltung der Startseite" description="Ohne Bild oder Text erscheint der jeweilige Teil nicht – es gibt keine Platzhalter.">
          <SettingsPanel>
            <StorefrontForm
              action={updateStorefrontAction}
              values={settings.storefront}
              items={items}
              locales={locales}
              defaultLocale={settings.shop.defaultLocale}
            />
          </SettingsPanel>
        </Section>
      </div>
    </>
  );
}
