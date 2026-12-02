import type { Locale } from "@/lib/countries";

/**
 * Namensraeume der Shop-Texte: messages/<locale>/<namespace>.json.
 * Neuer Namensraum = hier eintragen und in jedem Sprachordner eine Datei anlegen (statische Importe,
 * damit der Bundler je Sprache genau ein Paket erzeugt).
 */
export const NAMESPACES = ["common", "nav", "footer", "product", "cart", "checkout", "order", "account", "auth", "legal", "errors", "home", "catalog", "wishlist", "reviews"] as const;
export type Namespace = (typeof NAMESPACES)[number];
export type MessageTree = { [key: string]: string | MessageTree };
export type Messages = Record<Namespace, MessageTree>;

const loaders: Record<Locale, () => Promise<Messages>> = {
  it: async () => {
    const [common, nav, footer, product, cart, checkout, order, account, auth, legal, errors, home, catalog, wishlist, reviews] = await Promise.all([
      import("../../messages/it/common.json"),
      import("../../messages/it/nav.json"),
      import("../../messages/it/footer.json"),
      import("../../messages/it/product.json"),
      import("../../messages/it/cart.json"),
      import("../../messages/it/checkout.json"),
      import("../../messages/it/order.json"),
      import("../../messages/it/account.json"),
      import("../../messages/it/auth.json"),
      import("../../messages/it/legal.json"),
      import("../../messages/it/errors.json"),
      import("../../messages/it/home.json"),
      import("../../messages/it/catalog.json"),
      import("../../messages/it/wishlist.json"),
      import("../../messages/it/reviews.json"),
    ]);
    return {
      common: common.default,
      nav: nav.default,
      footer: footer.default,
      product: product.default,
      cart: cart.default,
      checkout: checkout.default,
      order: order.default,
      account: account.default,
      auth: auth.default,
      legal: legal.default,
      errors: errors.default,
      home: home.default,
      catalog: catalog.default,
      wishlist: wishlist.default,
      reviews: reviews.default,
    };
  },
  de: async () => {
    const [common, nav, footer, product, cart, checkout, order, account, auth, legal, errors, home, catalog, wishlist, reviews] = await Promise.all([
      import("../../messages/de/common.json"),
      import("../../messages/de/nav.json"),
      import("../../messages/de/footer.json"),
      import("../../messages/de/product.json"),
      import("../../messages/de/cart.json"),
      import("../../messages/de/checkout.json"),
      import("../../messages/de/order.json"),
      import("../../messages/de/account.json"),
      import("../../messages/de/auth.json"),
      import("../../messages/de/legal.json"),
      import("../../messages/de/errors.json"),
      import("../../messages/de/home.json"),
      import("../../messages/de/catalog.json"),
      import("../../messages/de/wishlist.json"),
      import("../../messages/de/reviews.json"),
    ]);
    return {
      common: common.default,
      nav: nav.default,
      footer: footer.default,
      product: product.default,
      cart: cart.default,
      checkout: checkout.default,
      order: order.default,
      account: account.default,
      auth: auth.default,
      legal: legal.default,
      errors: errors.default,
      home: home.default,
      catalog: catalog.default,
      wishlist: wishlist.default,
      reviews: reviews.default,
    };
  },
  en: async () => {
    const [common, nav, footer, product, cart, checkout, order, account, auth, legal, errors, home, catalog, wishlist, reviews] = await Promise.all([
      import("../../messages/en/common.json"),
      import("../../messages/en/nav.json"),
      import("../../messages/en/footer.json"),
      import("../../messages/en/product.json"),
      import("../../messages/en/cart.json"),
      import("../../messages/en/checkout.json"),
      import("../../messages/en/order.json"),
      import("../../messages/en/account.json"),
      import("../../messages/en/auth.json"),
      import("../../messages/en/legal.json"),
      import("../../messages/en/errors.json"),
      import("../../messages/en/home.json"),
      import("../../messages/en/catalog.json"),
      import("../../messages/en/wishlist.json"),
      import("../../messages/en/reviews.json"),
    ]);
    return {
      common: common.default,
      nav: nav.default,
      footer: footer.default,
      product: product.default,
      cart: cart.default,
      checkout: checkout.default,
      order: order.default,
      account: account.default,
      auth: auth.default,
      legal: legal.default,
      errors: errors.default,
      home: home.default,
      catalog: catalog.default,
      wishlist: wishlist.default,
      reviews: reviews.default,
    };
  },
  fr: async () => {
    const [common, nav, footer, product, cart, checkout, order, account, auth, legal, errors, home, catalog, wishlist, reviews] = await Promise.all([
      import("../../messages/fr/common.json"),
      import("../../messages/fr/nav.json"),
      import("../../messages/fr/footer.json"),
      import("../../messages/fr/product.json"),
      import("../../messages/fr/cart.json"),
      import("../../messages/fr/checkout.json"),
      import("../../messages/fr/order.json"),
      import("../../messages/fr/account.json"),
      import("../../messages/fr/auth.json"),
      import("../../messages/fr/legal.json"),
      import("../../messages/fr/errors.json"),
      import("../../messages/fr/home.json"),
      import("../../messages/fr/catalog.json"),
      import("../../messages/fr/wishlist.json"),
      import("../../messages/fr/reviews.json"),
    ]);
    return {
      common: common.default,
      nav: nav.default,
      footer: footer.default,
      product: product.default,
      cart: cart.default,
      checkout: checkout.default,
      order: order.default,
      account: account.default,
      auth: auth.default,
      legal: legal.default,
      errors: errors.default,
      home: home.default,
      catalog: catalog.default,
      wishlist: wishlist.default,
      reviews: reviews.default,
    };
  },
  es: async () => {
    const [common, nav, footer, product, cart, checkout, order, account, auth, legal, errors, home, catalog, wishlist, reviews] = await Promise.all([
      import("../../messages/es/common.json"),
      import("../../messages/es/nav.json"),
      import("../../messages/es/footer.json"),
      import("../../messages/es/product.json"),
      import("../../messages/es/cart.json"),
      import("../../messages/es/checkout.json"),
      import("../../messages/es/order.json"),
      import("../../messages/es/account.json"),
      import("../../messages/es/auth.json"),
      import("../../messages/es/legal.json"),
      import("../../messages/es/errors.json"),
      import("../../messages/es/home.json"),
      import("../../messages/es/catalog.json"),
      import("../../messages/es/wishlist.json"),
      import("../../messages/es/reviews.json"),
    ]);
    return {
      common: common.default,
      nav: nav.default,
      footer: footer.default,
      product: product.default,
      cart: cart.default,
      checkout: checkout.default,
      order: order.default,
      account: account.default,
      auth: auth.default,
      legal: legal.default,
      errors: errors.default,
      home: home.default,
      catalog: catalog.default,
      wishlist: wishlist.default,
      reviews: reviews.default,
    };
  },
};

/** Alle Namensraeume einer Sprache laden. */
export function loadNamespaces(locale: Locale): Promise<Messages> {
  return loaders[locale]();
}
