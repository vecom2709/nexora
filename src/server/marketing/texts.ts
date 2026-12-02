import type { Locale } from "@/lib/countries";

/**
 * Texte der Marketing-E-Mails und der regelbasierten Social-Media-Vorlagen in allen Shopsprachen.
 * Keine Werbeversprechen, keine erfundenen Bewertungen oder Siegel – nur Produktdaten aus dem Katalog.
 */

export type MailTexts = {
  confirm: { subject: string; heading: string; intro: string; button: string; ignore: string; validity: string };
  cart: {
    subject1: string;
    subject2: string;
    heading: string;
    intro1: string;
    intro2: string;
    items: string;
    button: string;
    reason: string;
  };
  unsubscribe: string;
  unsubscribeHint: string;
};

export const MAIL_TEXTS: Record<Locale, MailTexts> = {
  it: {
    confirm: {
      subject: "Conferma l'iscrizione alla newsletter di {shop}",
      heading: "Conferma la tua iscrizione",
      intro: "Hai chiesto di ricevere novità e offerte di {shop} via e-mail. Per completare l'iscrizione, conferma con il pulsante qui sotto.",
      button: "Confermo l'iscrizione",
      ignore: "Se non hai richiesto l'iscrizione, ignora questa e-mail: senza conferma non riceverai alcuna comunicazione promozionale.",
      validity: "Il link è valido per {days} giorni.",
    },
    cart: {
      subject1: "Hai lasciato qualcosa nel carrello – {shop}",
      subject2: "Il tuo carrello ti aspetta ancora – {shop}",
      heading: "Il tuo carrello",
      intro1: "Hai aggiunto alcuni articoli al carrello senza completare l'ordine. Eccoli:",
      intro2: "Ti ricordiamo un'ultima volta gli articoli nel tuo carrello:",
      items: "Articoli",
      button: "Vai al carrello",
      reason: "Ricevi questa e-mail perché hai acconsentito a ricevere comunicazioni promozionali da {shop}.",
    },
    unsubscribe: "Annulla l'iscrizione",
    unsubscribeHint: "Non vuoi più ricevere queste e-mail? Puoi annullare l'iscrizione in qualsiasi momento:",
  },
  de: {
    confirm: {
      subject: "Bitte bestätigen Sie Ihre Newsletter-Anmeldung bei {shop}",
      heading: "Anmeldung bestätigen",
      intro: "Sie möchten Neuigkeiten und Angebote von {shop} per E-Mail erhalten. Bitte bestätigen Sie die Anmeldung mit der Schaltfläche unten.",
      button: "Anmeldung bestätigen",
      ignore: "Falls Sie sich nicht angemeldet haben, ignorieren Sie diese E-Mail: Ohne Bestätigung erhalten Sie keine Werbung.",
      validity: "Der Link ist {days} Tage gültig.",
    },
    cart: {
      subject1: "Sie haben noch Artikel im Warenkorb – {shop}",
      subject2: "Ihr Warenkorb wartet noch – {shop}",
      heading: "Ihr Warenkorb",
      intro1: "Sie haben Artikel in den Warenkorb gelegt, die Bestellung aber nicht abgeschlossen. Das liegt noch bereit:",
      intro2: "Eine letzte Erinnerung an die Artikel in Ihrem Warenkorb:",
      items: "Artikel",
      button: "Zum Warenkorb",
      reason: "Sie erhalten diese E-Mail, weil Sie Werbung von {shop} per E-Mail zugestimmt haben.",
    },
    unsubscribe: "Abmelden",
    unsubscribeHint: "Sie möchten keine solchen E-Mails mehr erhalten? Sie können sich jederzeit abmelden:",
  },
  en: {
    confirm: {
      subject: "Please confirm your newsletter subscription to {shop}",
      heading: "Confirm your subscription",
      intro: "You asked to receive news and offers from {shop} by email. Please confirm your subscription using the button below.",
      button: "Confirm subscription",
      ignore: "If you did not sign up, simply ignore this email: without confirmation you will not receive any marketing emails.",
      validity: "The link is valid for {days} days.",
    },
    cart: {
      subject1: "You left something in your cart – {shop}",
      subject2: "Your cart is still waiting – {shop}",
      heading: "Your cart",
      intro1: "You added items to your cart but did not complete your order. Here they are:",
      intro2: "A final reminder about the items in your cart:",
      items: "Items",
      button: "Go to cart",
      reason: "You are receiving this email because you agreed to receive marketing emails from {shop}.",
    },
    unsubscribe: "Unsubscribe",
    unsubscribeHint: "Don't want these emails anymore? You can unsubscribe at any time:",
  },
  fr: {
    confirm: {
      subject: "Confirmez votre inscription à la newsletter de {shop}",
      heading: "Confirmez votre inscription",
      intro: "Vous avez demandé à recevoir les nouveautés et offres de {shop} par e-mail. Veuillez confirmer votre inscription avec le bouton ci-dessous.",
      button: "Confirmer l'inscription",
      ignore: "Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail : sans confirmation, vous ne recevrez aucune communication commerciale.",
      validity: "Le lien est valable {days} jours.",
    },
    cart: {
      subject1: "Vous avez oublié quelque chose dans votre panier – {shop}",
      subject2: "Votre panier vous attend toujours – {shop}",
      heading: "Votre panier",
      intro1: "Vous avez ajouté des articles à votre panier sans finaliser votre commande. Les voici :",
      intro2: "Un dernier rappel concernant les articles de votre panier :",
      items: "Articles",
      button: "Voir le panier",
      reason: "Vous recevez cet e-mail car vous avez accepté de recevoir des communications commerciales de {shop}.",
    },
    unsubscribe: "Se désinscrire",
    unsubscribeHint: "Vous ne souhaitez plus recevoir ces e-mails ? Vous pouvez vous désinscrire à tout moment :",
  },
  es: {
    confirm: {
      subject: "Confirma tu suscripción a la newsletter de {shop}",
      heading: "Confirma tu suscripción",
      intro: "Has solicitado recibir novedades y ofertas de {shop} por correo electrónico. Confirma tu suscripción con el botón de abajo.",
      button: "Confirmar suscripción",
      ignore: "Si no lo has solicitado, ignora este correo: sin confirmación no recibirás comunicaciones comerciales.",
      validity: "El enlace es válido durante {days} días.",
    },
    cart: {
      subject1: "Has dejado algo en tu carrito – {shop}",
      subject2: "Tu carrito todavía te espera – {shop}",
      heading: "Tu carrito",
      intro1: "Has añadido artículos a tu carrito sin completar el pedido. Aquí los tienes:",
      intro2: "Un último recordatorio sobre los artículos de tu carrito:",
      items: "Artículos",
      button: "Ir al carrito",
      reason: "Recibes este correo porque aceptaste recibir comunicaciones comerciales de {shop}.",
    },
    unsubscribe: "Darse de baja",
    unsubscribeHint: "¿No quieres recibir más estos correos? Puedes darte de baja en cualquier momento:",
  },
};

/** Ersetzt {name}-Platzhalter. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{([a-zA-Z]+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match));
}

export type ContentTexts = {
  price: string;
  priceFrom: string;
  linkInBio: string;
  shopNow: string;
  hook: string;
  scene1: string;
  scene2: string;
  scene3: string;
  cta: string;
  captionLabel: string;
  hookLabel: string;
  sceneLabel: string;
  ctaLabel: string;
  brand: string;
};

export const CONTENT_TEXTS: Record<Locale, ContentTexts> = {
  it: {
    price: "Prezzo: {price}",
    priceFrom: "A partire da {price}",
    linkInBio: "Link al prodotto nella bio.",
    shopNow: "Scopri il prodotto:",
    hook: "Ti presento {name}.",
    scene1: "Mostrare il prodotto da vicino: {name}.",
    scene2: "Mostrare l'utilizzo: {benefit}",
    scene3: "Inserire il prezzo in sovraimpressione: {price}.",
    cta: "Link al prodotto nella bio.",
    captionLabel: "Didascalia",
    hookLabel: "Apertura (0–3 s)",
    sceneLabel: "Scena",
    ctaLabel: "Invito all'azione",
    brand: "Marca: {brand}",
  },
  de: {
    price: "Preis: {price}",
    priceFrom: "Ab {price}",
    linkInBio: "Link zum Produkt in der Bio.",
    shopNow: "Zum Produkt:",
    hook: "Das ist {name}.",
    scene1: "Produkt aus der Nähe zeigen: {name}.",
    scene2: "Anwendung zeigen: {benefit}",
    scene3: "Preis einblenden: {price}.",
    cta: "Link zum Produkt in der Bio.",
    captionLabel: "Beschreibungstext",
    hookLabel: "Einstieg (0–3 s)",
    sceneLabel: "Szene",
    ctaLabel: "Handlungsaufforderung",
    brand: "Marke: {brand}",
  },
  en: {
    price: "Price: {price}",
    priceFrom: "From {price}",
    linkInBio: "Product link in bio.",
    shopNow: "See the product:",
    hook: "Meet {name}.",
    scene1: "Show the product up close: {name}.",
    scene2: "Show it in use: {benefit}",
    scene3: "Overlay the price: {price}.",
    cta: "Product link in bio.",
    captionLabel: "Caption",
    hookLabel: "Hook (0–3 s)",
    sceneLabel: "Scene",
    ctaLabel: "Call to action",
    brand: "Brand: {brand}",
  },
  fr: {
    price: "Prix : {price}",
    priceFrom: "À partir de {price}",
    linkInBio: "Lien vers le produit dans la bio.",
    shopNow: "Voir le produit :",
    hook: "Voici {name}.",
    scene1: "Montrer le produit de près : {name}.",
    scene2: "Montrer l'utilisation : {benefit}",
    scene3: "Afficher le prix à l'écran : {price}.",
    cta: "Lien vers le produit dans la bio.",
    captionLabel: "Légende",
    hookLabel: "Accroche (0–3 s)",
    sceneLabel: "Scène",
    ctaLabel: "Appel à l'action",
    brand: "Marque : {brand}",
  },
  es: {
    price: "Precio: {price}",
    priceFrom: "Desde {price}",
    linkInBio: "Enlace al producto en la bio.",
    shopNow: "Ver el producto:",
    hook: "Te presento {name}.",
    scene1: "Mostrar el producto de cerca: {name}.",
    scene2: "Mostrar el uso: {benefit}",
    scene3: "Mostrar el precio en pantalla: {price}.",
    cta: "Enlace al producto en la bio.",
    captionLabel: "Texto",
    hookLabel: "Gancho (0–3 s)",
    sceneLabel: "Escena",
    ctaLabel: "Llamada a la acción",
    brand: "Marca: {brand}",
  },
};
