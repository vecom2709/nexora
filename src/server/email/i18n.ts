import type { Locale } from "@/lib/countries";

/**
 * Mailtexte in allen Shop-Sprachen. Der Typ `Messages` erzwingt zur Compilezeit,
 * dass jede Sprache jeden Schluessel (mit denselben Parametern) besitzt.
 */
export type Messages = {
  common: {
    greeting: (name: string) => string;
    greetingGeneric: string;
    regards: (shop: string) => string;
    questions: (email: string) => string;
    vatId: string;
    taxCode: string;
  };
  order: {
    orderNumber: string;
    orderDate: string;
    viewOrder: string;
    confirmationSubject: (number: string, shop: string) => string;
    confirmationHeading: string;
    confirmationIntro: (number: string) => string;
    colItem: string;
    colQty: string;
    colPrice: string;
    sku: string;
    subtotal: string;
    subtotalNet: string;
    shipping: string;
    shippingNet: string;
    discount: string;
    vat: (rate: string) => string;
    total: string;
    shippingAddress: string;
    shippingMethod: string;
    taxDomestic: string;
    taxOss: (country: string) => string;
    taxReverseCharge: string;
    taxForfettarioNoVat: string;
    taxForfettarioOss: (country: string) => string;
    withdrawal: (days: number) => string;
    shippedSubject: (number: string) => string;
    shippedHeading: string;
    shippedIntro: (number: string) => string;
    shippedNoTracking: string;
    carrier: string;
    trackingNumber: string;
    shippedOn: string;
    trackShipment: string;
    refundedSubject: (number: string) => string;
    refundedHeading: string;
    refundedBody: (amount: string, number: string) => string;
    refundedTiming: string;
    cancelledSubject: (number: string) => string;
    cancelledHeading: string;
    cancelledBody: (number: string) => string;
    cancelledTimeout: string;
    cancelledNoCharge: string;
  };
  invoice: {
    subject: (documentNumber: string) => string;
    heading: string;
    body: (documentNumber: string) => string;
    bodyWithOrder: (documentNumber: string, orderNumber: string) => string;
    attached: string;
  };
  auth: {
    resetSubject: (shop: string) => string;
    resetHeading: string;
    resetBody: string;
    resetButton: string;
    resetIgnore: string;
    verifySubject: (shop: string) => string;
    verifyHeading: string;
    verifyBody: string;
    verifyButton: string;
    verifyIgnore: string;
    expires: (minutes: number) => string;
  };
  supplier: {
    subject: (poNumber: string, shop: string) => string;
    heading: (poNumber: string) => string;
    intro: (shop: string) => string;
    colSku: string;
    colItem: string;
    colQty: string;
    colUnitCost: string;
    totalCost: string;
    shipTo: string;
    phone: string;
    reference: string;
    csvAttached: string;
    confirm: string;
  };
  admin: {
    subjectPrefix: string;
    heading: string;
  };
  review: {
    subject: (orderNumber: string, shop: string) => string;
    heading: string;
    intro: (orderNumber: string) => string;
    rate: (productName: string) => string;
    note: string;
  };
  staffInvite: {
    subject: (shop: string) => string;
    heading: string;
    body: (shop: string) => string;
    role: string;
    button: string;
    ignore: string;
  };
};

const it: Messages = {
  common: {
    greeting: (name) => `Gentile ${name},`,
    greetingGeneric: "Gentile cliente,",
    regards: (shop) => `Cordiali saluti\n${shop}`,
    questions: (email) => `Hai domande? Scrivici a ${email}.`,
    vatId: "P. IVA",
    taxCode: "C.F.",
  },
  order: {
    orderNumber: "Numero d'ordine",
    orderDate: "Data dell'ordine",
    viewOrder: "Visualizza l'ordine",
    confirmationSubject: (number, shop) => `Conferma d'ordine ${number} – ${shop}`,
    confirmationHeading: "Grazie per il tuo ordine",
    confirmationIntro: (number) =>
      `abbiamo ricevuto il pagamento del tuo ordine ${number} e lo stiamo preparando. Riceverai un'altra e-mail non appena la merce sarà spedita.`,
    colItem: "Articolo",
    colQty: "Q.tà",
    colPrice: "Importo",
    sku: "Cod.",
    subtotal: "Subtotale",
    subtotalNet: "Subtotale (netto)",
    shipping: "Spedizione",
    shippingNet: "Spedizione (netto)",
    discount: "Sconto",
    vat: (rate) => `IVA ${rate}`,
    total: "Totale",
    shippingAddress: "Indirizzo di consegna",
    shippingMethod: "Metodo di spedizione",
    taxDomestic: "Tutti i prezzi sono comprensivi di IVA italiana.",
    taxOss: (country) => `Tutti i prezzi sono comprensivi dell'IVA del Paese di destinazione (${country}), versata tramite il regime OSS.`,
    taxReverseCharge:
      "Cessione intracomunitaria non imponibile ai sensi dell'art. 41 D.L. 331/1993. Inversione contabile: l'IVA è dovuta dal cessionario.",
    taxForfettarioNoVat:
      "Operazione senza applicazione dell'IVA ai sensi dell'art. 1, commi 54-89, L. 190/2014 (regime forfettario).",
    taxForfettarioOss: (country) =>
      `Tutti i prezzi sono comprensivi dell'IVA del Paese di destinazione (${country}), versata tramite il regime OSS. Venditore in regime forfettario (art. 1, commi 54-89, L. 190/2014).`,
    withdrawal: (days) =>
      `Diritto di recesso: in qualità di consumatore puoi recedere dal contratto entro ${days} giorni dal ricevimento della merce, senza indicarne le ragioni. I dettagli sono riportati nell'informativa sul recesso sul nostro sito.`,
    shippedSubject: (number) => `Il tuo ordine ${number} è stato spedito`,
    shippedHeading: "Il tuo ordine è in viaggio",
    shippedIntro: (number) => `la merce del tuo ordine ${number} è stata affidata al corriere.`,
    shippedNoTracking: "Per questa spedizione non è disponibile un codice di tracciamento.",
    carrier: "Corriere",
    trackingNumber: "Codice di tracciamento",
    shippedOn: "Spedito il",
    trackShipment: "Segui la spedizione",
    refundedSubject: (number) => `Rimborso per l'ordine ${number}`,
    refundedHeading: "Il tuo rimborso è stato disposto",
    refundedBody: (amount, number) => `abbiamo rimborsato ${amount} per il tuo ordine ${number}.`,
    refundedTiming:
      "L'importo viene riaccreditato sul metodo di pagamento utilizzato per l'acquisto. A seconda della banca, l'accredito può richiedere da 5 a 10 giorni lavorativi.",
    cancelledSubject: (number) => `Il tuo ordine ${number} è stato annullato`,
    cancelledHeading: "Ordine annullato",
    cancelledBody: (number) => `il tuo ordine ${number} è stato annullato.`,
    cancelledTimeout: "Non abbiamo ricevuto alcun pagamento entro il termine previsto.",
    cancelledNoCharge: "Non ti è stato addebitato alcun importo. Puoi effettuare un nuovo ordine in qualsiasi momento.",
  },
  invoice: {
    subject: (doc) => `La tua fattura ${doc}`,
    heading: "La tua fattura",
    body: (doc) => `in allegato trovi la fattura ${doc} in formato PDF.`,
    bodyWithOrder: (doc, order) => `in allegato trovi la fattura ${doc} relativa all'ordine ${order} in formato PDF.`,
    attached: "Copia di cortesia: per i destinatari italiani il documento fiscalmente valido è la fattura elettronica trasmessa tramite il Sistema di Interscambio.",
  },
  auth: {
    resetSubject: (shop) => `Reimposta la tua password – ${shop}`,
    resetHeading: "Reimposta la password",
    resetBody: "abbiamo ricevuto una richiesta di reimpostazione della password del tuo account. Clicca sul pulsante per sceglierne una nuova.",
    resetButton: "Reimposta la password",
    resetIgnore: "Se non hai richiesto tu la reimpostazione, ignora questa e-mail: la tua password resta invariata.",
    verifySubject: (shop) => `Conferma il tuo indirizzo e-mail – ${shop}`,
    verifyHeading: "Conferma il tuo indirizzo e-mail",
    verifyBody: "per completare la registrazione conferma il tuo indirizzo e-mail.",
    verifyButton: "Conferma l'indirizzo e-mail",
    verifyIgnore: "Se non hai creato tu l'account, ignora questa e-mail.",
    expires: (minutes) => `Il link è valido per ${minutes} minuti.`,
  },
  supplier: {
    subject: (po, shop) => `Ordine d'acquisto ${po} – ${shop}`,
    heading: (po) => `Ordine d'acquisto ${po}`,
    intro: (shop) => `vi preghiamo di evadere il seguente ordine per conto di ${shop} e di spedirlo direttamente al destinatario indicato (dropshipping). Non inserire nel pacco fatture o listini prezzi.`,
    colSku: "Codice articolo",
    colItem: "Descrizione",
    colQty: "Q.tà",
    colUnitCost: "Prezzo unitario (netto)",
    totalCost: "Totale merce (netto)",
    shipTo: "Destinatario della spedizione",
    phone: "Tel.",
    reference: "Nostro riferimento",
    csvAttached: "L'ordine è allegato anche in formato CSV.",
    confirm: "Vi preghiamo di confermare l'ordine e di comunicarci corriere e codice di tracciamento non appena la merce viene spedita.",
  },
  admin: {
    subjectPrefix: "Avviso",
    heading: "Avviso di sistema",
  },
  review: {
    subject: (number, shop) => `Com'è andato il tuo ordine ${number}? – ${shop}`,
    heading: "La tua opinione conta",
    intro: (number) => `il tuo ordine ${number} risulta consegnato. Se vuoi, puoi valutare gli articoli acquistati: la tua recensione aiuta altri clienti nella scelta.`,
    rate: (name) => `Valuta: ${name}`,
    note: "Per scrivere la recensione accedi al tuo account cliente. Le recensioni vengono verificate prima della pubblicazione.",
  },
  staffInvite: {
    subject: (shop) => `Invito all'area di amministrazione – ${shop}`,
    heading: "Benvenuto nel team",
    body: (shop) => `è stato creato per te un account nell'area di amministrazione di ${shop}. Clicca sul pulsante per scegliere la tua password e accedere.`,
    role: "Ruolo",
    button: "Imposta la password",
    ignore: "Se non ti aspettavi questo invito, ignora questa e-mail e informa il gestore del negozio.",
  },
};

const de: Messages = {
  common: {
    greeting: (name) => `Guten Tag ${name},`,
    greetingGeneric: "Guten Tag,",
    regards: (shop) => `Freundliche Grüße\n${shop}`,
    questions: (email) => `Fragen? Schreiben Sie uns an ${email}.`,
    vatId: "USt-IdNr. (P. IVA)",
    taxCode: "Steuernummer (C.F.)",
  },
  order: {
    orderNumber: "Bestellnummer",
    orderDate: "Bestelldatum",
    viewOrder: "Bestellung ansehen",
    confirmationSubject: (number, shop) => `Bestellbestätigung ${number} – ${shop}`,
    confirmationHeading: "Vielen Dank für Ihre Bestellung",
    confirmationIntro: (number) =>
      `wir haben die Zahlung für Ihre Bestellung ${number} erhalten und bereiten den Versand vor. Sobald die Ware unterwegs ist, erhalten Sie eine weitere E-Mail.`,
    colItem: "Artikel",
    colQty: "Menge",
    colPrice: "Betrag",
    sku: "Art.-Nr.",
    subtotal: "Zwischensumme",
    subtotalNet: "Zwischensumme (netto)",
    shipping: "Versand",
    shippingNet: "Versand (netto)",
    discount: "Rabatt",
    vat: (rate) => `USt. ${rate}`,
    total: "Gesamtbetrag",
    shippingAddress: "Lieferadresse",
    shippingMethod: "Versandart",
    taxDomestic: "Alle Preise enthalten die italienische Umsatzsteuer (IVA).",
    taxOss: (country) => `Alle Preise enthalten die Umsatzsteuer des Bestimmungslandes (${country}); sie wird über das OSS-Verfahren abgeführt.`,
    taxReverseCharge:
      "Steuerfreie innergemeinschaftliche Lieferung (Art. 41 D.L. 331/1993). Steuerschuldnerschaft des Leistungsempfängers (Reverse Charge).",
    taxForfettarioNoVat:
      "Kein Ausweis von Umsatzsteuer: Der Verkäufer unterliegt der italienischen Pauschalbesteuerung (regime forfettario, Art. 1 Abs. 54-89 Gesetz 190/2014).",
    taxForfettarioOss: (country) =>
      `Alle Preise enthalten die Umsatzsteuer des Bestimmungslandes (${country}); sie wird über das OSS-Verfahren abgeführt. Der Verkäufer unterliegt der italienischen Pauschalbesteuerung (regime forfettario).`,
    withdrawal: (days) =>
      `Widerrufsrecht: Als Verbraucher können Sie diesen Vertrag innerhalb von ${days} Tagen nach Erhalt der Ware ohne Angabe von Gründen widerrufen. Einzelheiten finden Sie in der Widerrufsbelehrung auf unserer Website.`,
    shippedSubject: (number) => `Ihre Bestellung ${number} wurde versandt`,
    shippedHeading: "Ihre Bestellung ist unterwegs",
    shippedIntro: (number) => `die Ware aus Ihrer Bestellung ${number} wurde an den Versanddienstleister übergeben.`,
    shippedNoTracking: "Für diese Sendung liegt keine Sendungsnummer vor.",
    carrier: "Versanddienstleister",
    trackingNumber: "Sendungsnummer",
    shippedOn: "Versandt am",
    trackShipment: "Sendung verfolgen",
    refundedSubject: (number) => `Erstattung zu Ihrer Bestellung ${number}`,
    refundedHeading: "Ihre Erstattung wurde veranlasst",
    refundedBody: (amount, number) => `wir haben Ihnen ${amount} für Ihre Bestellung ${number} erstattet.`,
    refundedTiming:
      "Der Betrag wird dem beim Kauf verwendeten Zahlungsmittel gutgeschrieben. Je nach Bank kann die Gutschrift 5 bis 10 Werktage dauern.",
    cancelledSubject: (number) => `Ihre Bestellung ${number} wurde storniert`,
    cancelledHeading: "Bestellung storniert",
    cancelledBody: (number) => `Ihre Bestellung ${number} wurde storniert.`,
    cancelledTimeout: "Innerhalb der Zahlungsfrist ist keine Zahlung bei uns eingegangen.",
    cancelledNoCharge: "Es wurde kein Betrag abgebucht. Sie können jederzeit erneut bestellen.",
  },
  invoice: {
    subject: (doc) => `Ihre Rechnung ${doc}`,
    heading: "Ihre Rechnung",
    body: (doc) => `im Anhang finden Sie die Rechnung ${doc} als PDF.`,
    bodyWithOrder: (doc, order) => `im Anhang finden Sie die Rechnung ${doc} zu Ihrer Bestellung ${order} als PDF.`,
    attached: "Hinweis: Für Empfänger in Italien ist die über das Sistema di Interscambio übermittelte elektronische Rechnung das steuerlich maßgebliche Dokument; das PDF ist eine Kopie.",
  },
  auth: {
    resetSubject: (shop) => `Passwort zurücksetzen – ${shop}`,
    resetHeading: "Passwort zurücksetzen",
    resetBody: "für Ihr Konto wurde das Zurücksetzen des Passworts angefordert. Über die Schaltfläche vergeben Sie ein neues Passwort.",
    resetButton: "Neues Passwort vergeben",
    resetIgnore: "Falls Sie das nicht angefordert haben, ignorieren Sie diese E-Mail – Ihr Passwort bleibt unverändert.",
    verifySubject: (shop) => `E-Mail-Adresse bestätigen – ${shop}`,
    verifyHeading: "E-Mail-Adresse bestätigen",
    verifyBody: "bitte bestätigen Sie Ihre E-Mail-Adresse, um die Registrierung abzuschließen.",
    verifyButton: "E-Mail-Adresse bestätigen",
    verifyIgnore: "Falls Sie kein Konto angelegt haben, ignorieren Sie diese E-Mail.",
    expires: (minutes) => `Der Link ist ${minutes} Minuten gültig.`,
  },
  supplier: {
    subject: (po, shop) => `Bestellung ${po} – ${shop}`,
    heading: (po) => `Bestellung ${po}`,
    intro: (shop) => `bitte führen Sie die folgende Bestellung im Auftrag von ${shop} aus und versenden Sie die Ware direkt an den genannten Empfänger (Dropshipping). Bitte legen Sie dem Paket keine Rechnung und keine Preisliste bei.`,
    colSku: "Artikelnummer",
    colItem: "Bezeichnung",
    colQty: "Menge",
    colUnitCost: "Stückpreis (netto)",
    totalCost: "Warenwert (netto)",
    shipTo: "Lieferempfänger",
    phone: "Tel.",
    reference: "Unsere Referenz",
    csvAttached: "Die Bestellung liegt zusätzlich als CSV-Datei bei.",
    confirm: "Bitte bestätigen Sie die Bestellung und teilen Sie uns Versanddienstleister und Sendungsnummer mit, sobald die Ware versandt ist.",
  },
  admin: {
    subjectPrefix: "Hinweis",
    heading: "Systemmeldung",
  },
  review: {
    subject: (number, shop) => `Wie zufrieden sind Sie mit Ihrer Bestellung ${number}? – ${shop}`,
    heading: "Ihre Meinung zählt",
    intro: (number) => `Ihre Bestellung ${number} wurde zugestellt. Wenn Sie möchten, können Sie die gekauften Artikel bewerten – Ihre Bewertung hilft anderen Kundinnen und Kunden bei der Auswahl.`,
    rate: (name) => `Bewerten: ${name}`,
    note: "Zum Schreiben der Bewertung melden Sie sich in Ihrem Kundenkonto an. Bewertungen werden vor der Veröffentlichung geprüft.",
  },
  staffInvite: {
    subject: (shop) => `Einladung in die Verwaltung – ${shop}`,
    heading: "Willkommen im Team",
    body: (shop) => `für Sie wurde ein Konto in der Verwaltung von ${shop} angelegt. Über die Schaltfläche legen Sie Ihr Passwort fest und melden sich an.`,
    role: "Rolle",
    button: "Passwort festlegen",
    ignore: "Falls Sie diese Einladung nicht erwartet haben, ignorieren Sie diese E-Mail und informieren Sie den Shopbetreiber.",
  },
};

const en: Messages = {
  common: {
    greeting: (name) => `Hello ${name},`,
    greetingGeneric: "Hello,",
    regards: (shop) => `Kind regards\n${shop}`,
    questions: (email) => `Questions? Write to us at ${email}.`,
    vatId: "VAT no. (P. IVA)",
    taxCode: "Tax code (C.F.)",
  },
  order: {
    orderNumber: "Order number",
    orderDate: "Order date",
    viewOrder: "View your order",
    confirmationSubject: (number, shop) => `Order confirmation ${number} – ${shop}`,
    confirmationHeading: "Thank you for your order",
    confirmationIntro: (number) =>
      `we have received the payment for your order ${number} and are preparing it for dispatch. You will receive another email as soon as your goods are on their way.`,
    colItem: "Item",
    colQty: "Qty",
    colPrice: "Amount",
    sku: "SKU",
    subtotal: "Subtotal",
    subtotalNet: "Subtotal (net)",
    shipping: "Shipping",
    shippingNet: "Shipping (net)",
    discount: "Discount",
    vat: (rate) => `VAT ${rate}`,
    total: "Total",
    shippingAddress: "Delivery address",
    shippingMethod: "Shipping method",
    taxDomestic: "All prices include Italian VAT (IVA).",
    taxOss: (country) => `All prices include the VAT of the country of destination (${country}), which is remitted through the OSS scheme.`,
    taxReverseCharge:
      "VAT-exempt intra-Community supply (Art. 41 D.L. 331/1993). Reverse charge: the customer is liable for the VAT.",
    taxForfettarioNoVat:
      "No VAT is charged: the seller operates under the Italian flat-rate scheme (regime forfettario, Art. 1(54-89) Law 190/2014).",
    taxForfettarioOss: (country) =>
      `All prices include the VAT of the country of destination (${country}), which is remitted through the OSS scheme. The seller operates under the Italian flat-rate scheme (regime forfettario).`,
    withdrawal: (days) =>
      `Right of withdrawal: as a consumer you may withdraw from this contract within ${days} days of receiving the goods without giving any reason. Details can be found in the withdrawal policy on our website.`,
    shippedSubject: (number) => `Your order ${number} has been shipped`,
    shippedHeading: "Your order is on its way",
    shippedIntro: (number) => `the goods from your order ${number} have been handed over to the carrier.`,
    shippedNoTracking: "No tracking number is available for this shipment.",
    carrier: "Carrier",
    trackingNumber: "Tracking number",
    shippedOn: "Shipped on",
    trackShipment: "Track your shipment",
    refundedSubject: (number) => `Refund for your order ${number}`,
    refundedHeading: "Your refund has been issued",
    refundedBody: (amount, number) => `we have refunded ${amount} for your order ${number}.`,
    refundedTiming:
      "The amount is credited to the payment method used for the purchase. Depending on your bank, this can take 5 to 10 business days.",
    cancelledSubject: (number) => `Your order ${number} has been cancelled`,
    cancelledHeading: "Order cancelled",
    cancelledBody: (number) => `your order ${number} has been cancelled.`,
    cancelledTimeout: "We did not receive a payment within the payment period.",
    cancelledNoCharge: "You have not been charged. You are welcome to place a new order at any time.",
  },
  invoice: {
    subject: (doc) => `Your invoice ${doc}`,
    heading: "Your invoice",
    body: (doc) => `please find invoice ${doc} attached as a PDF.`,
    bodyWithOrder: (doc, order) => `please find invoice ${doc} for your order ${order} attached as a PDF.`,
    attached: "Note: for recipients in Italy the electronic invoice transmitted through the Sistema di Interscambio is the document valid for tax purposes; the PDF is a copy.",
  },
  auth: {
    resetSubject: (shop) => `Reset your password – ${shop}`,
    resetHeading: "Reset your password",
    resetBody: "a password reset was requested for your account. Use the button below to choose a new password.",
    resetButton: "Choose a new password",
    resetIgnore: "If you did not request this, you can ignore this email – your password stays unchanged.",
    verifySubject: (shop) => `Confirm your email address – ${shop}`,
    verifyHeading: "Confirm your email address",
    verifyBody: "please confirm your email address to complete your registration.",
    verifyButton: "Confirm email address",
    verifyIgnore: "If you did not create an account, you can ignore this email.",
    expires: (minutes) => `The link is valid for ${minutes} minutes.`,
  },
  supplier: {
    subject: (po, shop) => `Purchase order ${po} – ${shop}`,
    heading: (po) => `Purchase order ${po}`,
    intro: (shop) => `please fulfil the following order on behalf of ${shop} and ship it directly to the recipient below (dropshipping). Please do not include an invoice or price list in the parcel.`,
    colSku: "Item number",
    colItem: "Description",
    colQty: "Qty",
    colUnitCost: "Unit price (net)",
    totalCost: "Goods total (net)",
    shipTo: "Ship to",
    phone: "Phone",
    reference: "Our reference",
    csvAttached: "The order is also attached as a CSV file.",
    confirm: "Please confirm the order and send us the carrier and tracking number as soon as the goods have been shipped.",
  },
  admin: {
    subjectPrefix: "Alert",
    heading: "System alert",
  },
  review: {
    subject: (number, shop) => `How was your order ${number}? – ${shop}`,
    heading: "Your opinion matters",
    intro: (number) => `your order ${number} has been delivered. If you like, you can rate the items you bought – your review helps other customers choose.`,
    rate: (name) => `Rate: ${name}`,
    note: "To write your review, sign in to your customer account. Reviews are checked before they are published.",
  },
  staffInvite: {
    subject: (shop) => `Invitation to the admin area – ${shop}`,
    heading: "Welcome to the team",
    body: (shop) => `an account has been created for you in the admin area of ${shop}. Use the button to set your password and sign in.`,
    role: "Role",
    button: "Set password",
    ignore: "If you did not expect this invitation, ignore this email and let the shop owner know.",
  },
};

const fr: Messages = {
  common: {
    greeting: (name) => `Bonjour ${name},`,
    greetingGeneric: "Bonjour,",
    regards: (shop) => `Cordialement\n${shop}`,
    questions: (email) => `Une question ? Écrivez-nous à ${email}.`,
    vatId: "N° TVA (P. IVA)",
    taxCode: "Code fiscal (C.F.)",
  },
  order: {
    orderNumber: "Numéro de commande",
    orderDate: "Date de commande",
    viewOrder: "Voir la commande",
    confirmationSubject: (number, shop) => `Confirmation de commande ${number} – ${shop}`,
    confirmationHeading: "Merci pour votre commande",
    confirmationIntro: (number) =>
      `nous avons bien reçu le paiement de votre commande ${number} et préparons son expédition. Vous recevrez un autre e-mail dès que votre colis sera en route.`,
    colItem: "Article",
    colQty: "Qté",
    colPrice: "Montant",
    sku: "Réf.",
    subtotal: "Sous-total",
    subtotalNet: "Sous-total (HT)",
    shipping: "Livraison",
    shippingNet: "Livraison (HT)",
    discount: "Remise",
    vat: (rate) => `TVA ${rate}`,
    total: "Total",
    shippingAddress: "Adresse de livraison",
    shippingMethod: "Mode de livraison",
    taxDomestic: "Tous les prix incluent la TVA italienne (IVA).",
    taxOss: (country) => `Tous les prix incluent la TVA du pays de destination (${country}), reversée via le guichet unique OSS.`,
    taxReverseCharge:
      "Livraison intracommunautaire exonérée de TVA (art. 41 D.L. 331/1993). Autoliquidation : la TVA est due par le preneur.",
    taxForfettarioNoVat:
      "Aucune TVA n'est facturée : le vendeur relève du régime forfaitaire italien (regime forfettario, art. 1, al. 54-89, loi 190/2014).",
    taxForfettarioOss: (country) =>
      `Tous les prix incluent la TVA du pays de destination (${country}), reversée via le guichet unique OSS. Le vendeur relève du régime forfaitaire italien (regime forfettario).`,
    withdrawal: (days) =>
      `Droit de rétractation : en tant que consommateur, vous pouvez vous rétracter dans un délai de ${days} jours à compter de la réception de la marchandise, sans avoir à motiver votre décision. Les modalités figurent dans les informations sur le droit de rétractation sur notre site.`,
    shippedSubject: (number) => `Votre commande ${number} a été expédiée`,
    shippedHeading: "Votre commande est en route",
    shippedIntro: (number) => `les articles de votre commande ${number} ont été remis au transporteur.`,
    shippedNoTracking: "Aucun numéro de suivi n'est disponible pour cet envoi.",
    carrier: "Transporteur",
    trackingNumber: "Numéro de suivi",
    shippedOn: "Expédié le",
    trackShipment: "Suivre le colis",
    refundedSubject: (number) => `Remboursement de votre commande ${number}`,
    refundedHeading: "Votre remboursement a été effectué",
    refundedBody: (amount, number) => `nous vous avons remboursé ${amount} pour votre commande ${number}.`,
    refundedTiming:
      "Le montant est recrédité sur le moyen de paiement utilisé lors de l'achat. Selon votre banque, cela peut prendre de 5 à 10 jours ouvrés.",
    cancelledSubject: (number) => `Votre commande ${number} a été annulée`,
    cancelledHeading: "Commande annulée",
    cancelledBody: (number) => `votre commande ${number} a été annulée.`,
    cancelledTimeout: "Nous n'avons reçu aucun paiement dans le délai prévu.",
    cancelledNoCharge: "Aucun montant n'a été débité. Vous pouvez passer une nouvelle commande à tout moment.",
  },
  invoice: {
    subject: (doc) => `Votre facture ${doc}`,
    heading: "Votre facture",
    body: (doc) => `vous trouverez en pièce jointe la facture ${doc} au format PDF.`,
    bodyWithOrder: (doc, order) => `vous trouverez en pièce jointe la facture ${doc} relative à votre commande ${order} au format PDF.`,
    attached: "Remarque : pour les destinataires en Italie, la facture électronique transmise via le Sistema di Interscambio constitue le document fiscalement valable ; le PDF en est une copie.",
  },
  auth: {
    resetSubject: (shop) => `Réinitialisez votre mot de passe – ${shop}`,
    resetHeading: "Réinitialiser le mot de passe",
    resetBody: "une réinitialisation du mot de passe a été demandée pour votre compte. Cliquez sur le bouton pour en choisir un nouveau.",
    resetButton: "Choisir un nouveau mot de passe",
    resetIgnore: "Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail : votre mot de passe reste inchangé.",
    verifySubject: (shop) => `Confirmez votre adresse e-mail – ${shop}`,
    verifyHeading: "Confirmez votre adresse e-mail",
    verifyBody: "veuillez confirmer votre adresse e-mail pour finaliser votre inscription.",
    verifyButton: "Confirmer l'adresse e-mail",
    verifyIgnore: "Si vous n'avez pas créé de compte, ignorez cet e-mail.",
    expires: (minutes) => `Le lien est valable ${minutes} minutes.`,
  },
  supplier: {
    subject: (po, shop) => `Bon de commande ${po} – ${shop}`,
    heading: (po) => `Bon de commande ${po}`,
    intro: (shop) => `merci de traiter la commande suivante pour le compte de ${shop} et de l'expédier directement au destinataire indiqué (dropshipping). Merci de ne joindre au colis ni facture ni liste de prix.`,
    colSku: "Référence",
    colItem: "Désignation",
    colQty: "Qté",
    colUnitCost: "Prix unitaire (HT)",
    totalCost: "Total marchandises (HT)",
    shipTo: "Destinataire de la livraison",
    phone: "Tél.",
    reference: "Notre référence",
    csvAttached: "La commande est également jointe au format CSV.",
    confirm: "Merci de confirmer la commande et de nous communiquer le transporteur et le numéro de suivi dès l'expédition.",
  },
  admin: {
    subjectPrefix: "Alerte",
    heading: "Alerte système",
  },
  review: {
    subject: (number, shop) => `Votre commande ${number} vous a-t-elle plu ? – ${shop}`,
    heading: "Votre avis compte",
    intro: (number) => `votre commande ${number} a été livrée. Si vous le souhaitez, vous pouvez évaluer les articles achetés : votre avis aide d'autres clients à faire leur choix.`,
    rate: (name) => `Évaluer : ${name}`,
    note: "Pour rédiger votre avis, connectez-vous à votre compte client. Les avis sont vérifiés avant leur publication.",
  },
  staffInvite: {
    subject: (shop) => `Invitation à l'espace d'administration – ${shop}`,
    heading: "Bienvenue dans l'équipe",
    body: (shop) => `un compte a été créé pour vous dans l'espace d'administration de ${shop}. Utilisez le bouton pour définir votre mot de passe et vous connecter.`,
    role: "Rôle",
    button: "Définir le mot de passe",
    ignore: "Si vous n'attendiez pas cette invitation, ignorez cet e-mail et prévenez le gérant de la boutique.",
  },
};

const es: Messages = {
  common: {
    greeting: (name) => `Hola, ${name}:`,
    greetingGeneric: "Hola:",
    regards: (shop) => `Un saludo\n${shop}`,
    questions: (email) => `¿Tienes alguna pregunta? Escríbenos a ${email}.`,
    vatId: "N.º IVA (P. IVA)",
    taxCode: "Código fiscal (C.F.)",
  },
  order: {
    orderNumber: "Número de pedido",
    orderDate: "Fecha del pedido",
    viewOrder: "Ver el pedido",
    confirmationSubject: (number, shop) => `Confirmación del pedido ${number} – ${shop}`,
    confirmationHeading: "Gracias por tu pedido",
    confirmationIntro: (number) =>
      `hemos recibido el pago de tu pedido ${number} y estamos preparando el envío. Recibirás otro correo en cuanto la mercancía esté en camino.`,
    colItem: "Artículo",
    colQty: "Cant.",
    colPrice: "Importe",
    sku: "Ref.",
    subtotal: "Subtotal",
    subtotalNet: "Subtotal (sin IVA)",
    shipping: "Envío",
    shippingNet: "Envío (sin IVA)",
    discount: "Descuento",
    vat: (rate) => `IVA ${rate}`,
    total: "Total",
    shippingAddress: "Dirección de entrega",
    shippingMethod: "Método de envío",
    taxDomestic: "Todos los precios incluyen el IVA italiano.",
    taxOss: (country) => `Todos los precios incluyen el IVA del país de destino (${country}), ingresado a través del régimen de ventanilla única (OSS).`,
    taxReverseCharge:
      "Entrega intracomunitaria exenta de IVA (art. 41 D.L. 331/1993). Inversión del sujeto pasivo: el IVA corresponde al destinatario.",
    taxForfettarioNoVat:
      "Operación sin IVA: el vendedor está acogido al régimen a tanto alzado italiano (regime forfettario, art. 1, apdos. 54-89, Ley 190/2014).",
    taxForfettarioOss: (country) =>
      `Todos los precios incluyen el IVA del país de destino (${country}), ingresado a través del régimen de ventanilla única (OSS). El vendedor está acogido al régimen a tanto alzado italiano (regime forfettario).`,
    withdrawal: (days) =>
      `Derecho de desistimiento: como consumidor puedes desistir del contrato en un plazo de ${days} días desde la recepción de la mercancía, sin necesidad de justificación. Encontrarás los detalles en la información sobre el desistimiento de nuestro sitio web.`,
    shippedSubject: (number) => `Tu pedido ${number} ha sido enviado`,
    shippedHeading: "Tu pedido está en camino",
    shippedIntro: (number) => `la mercancía de tu pedido ${number} se ha entregado al transportista.`,
    shippedNoTracking: "No hay número de seguimiento disponible para este envío.",
    carrier: "Transportista",
    trackingNumber: "Número de seguimiento",
    shippedOn: "Enviado el",
    trackShipment: "Seguir el envío",
    refundedSubject: (number) => `Reembolso de tu pedido ${number}`,
    refundedHeading: "Hemos tramitado tu reembolso",
    refundedBody: (amount, number) => `te hemos reembolsado ${amount} por tu pedido ${number}.`,
    refundedTiming:
      "El importe se abona en el medio de pago utilizado en la compra. Según tu banco, el abono puede tardar de 5 a 10 días hábiles.",
    cancelledSubject: (number) => `Tu pedido ${number} ha sido cancelado`,
    cancelledHeading: "Pedido cancelado",
    cancelledBody: (number) => `tu pedido ${number} ha sido cancelado.`,
    cancelledTimeout: "No hemos recibido ningún pago dentro del plazo previsto.",
    cancelledNoCharge: "No se te ha cobrado ningún importe. Puedes realizar un nuevo pedido cuando quieras.",
  },
  invoice: {
    subject: (doc) => `Tu factura ${doc}`,
    heading: "Tu factura",
    body: (doc) => `adjuntamos la factura ${doc} en formato PDF.`,
    bodyWithOrder: (doc, order) => `adjuntamos la factura ${doc} correspondiente a tu pedido ${order} en formato PDF.`,
    attached: "Nota: para destinatarios en Italia, la factura electrónica transmitida a través del Sistema di Interscambio es el documento con validez fiscal; el PDF es una copia.",
  },
  auth: {
    resetSubject: (shop) => `Restablece tu contraseña – ${shop}`,
    resetHeading: "Restablecer la contraseña",
    resetBody: "se ha solicitado restablecer la contraseña de tu cuenta. Pulsa el botón para elegir una nueva.",
    resetButton: "Elegir una nueva contraseña",
    resetIgnore: "Si no lo has solicitado tú, ignora este correo: tu contraseña no cambiará.",
    verifySubject: (shop) => `Confirma tu dirección de correo – ${shop}`,
    verifyHeading: "Confirma tu dirección de correo",
    verifyBody: "confirma tu dirección de correo electrónico para completar el registro.",
    verifyButton: "Confirmar la dirección de correo",
    verifyIgnore: "Si no has creado ninguna cuenta, ignora este correo.",
    expires: (minutes) => `El enlace es válido durante ${minutes} minutos.`,
  },
  supplier: {
    subject: (po, shop) => `Orden de compra ${po} – ${shop}`,
    heading: (po) => `Orden de compra ${po}`,
    intro: (shop) => `les rogamos que tramiten el siguiente pedido por cuenta de ${shop} y lo envíen directamente al destinatario indicado (dropshipping). Por favor, no incluyan factura ni lista de precios en el paquete.`,
    colSku: "Referencia",
    colItem: "Descripción",
    colQty: "Cant.",
    colUnitCost: "Precio unitario (neto)",
    totalCost: "Total mercancía (neto)",
    shipTo: "Destinatario del envío",
    phone: "Tel.",
    reference: "Nuestra referencia",
    csvAttached: "El pedido se adjunta también en formato CSV.",
    confirm: "Les rogamos que confirmen el pedido y nos comuniquen el transportista y el número de seguimiento en cuanto se envíe la mercancía.",
  },
  admin: {
    subjectPrefix: "Aviso",
    heading: "Aviso del sistema",
  },
  review: {
    subject: (number, shop) => `¿Qué tal tu pedido ${number}? – ${shop}`,
    heading: "Tu opinión cuenta",
    intro: (number) => `tu pedido ${number} ha sido entregado. Si quieres, puedes valorar los artículos que has comprado: tu opinión ayuda a otros clientes a elegir.`,
    rate: (name) => `Valorar: ${name}`,
    note: "Para escribir tu opinión, inicia sesión en tu cuenta de cliente. Las opiniones se revisan antes de publicarse.",
  },
  staffInvite: {
    subject: (shop) => `Invitación al área de administración – ${shop}`,
    heading: "Te damos la bienvenida al equipo",
    body: (shop) => `se ha creado para ti una cuenta en el área de administración de ${shop}. Usa el botón para establecer tu contraseña e iniciar sesión.`,
    role: "Rol",
    button: "Establecer contraseña",
    ignore: "Si no esperabas esta invitación, ignora este correo e informa al responsable de la tienda.",
  },
};

export const MESSAGES: Record<Locale, Messages> = { it, de, en, fr, es };

export function messagesFor(locale: Locale): Messages {
  return MESSAGES[locale];
}
