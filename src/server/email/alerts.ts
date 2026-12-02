import type { Locale } from "@/lib/countries";
import { formatMoney } from "@/lib/money";

/**
 * Lesbare Darstellung der strukturierten Systemmeldungen (admin_alert mit data.kind).
 * Jede Art hat Titel und Erlaeuterung mit Handlungsempfehlung in allen Shopsprachen;
 * die uebrigen Datenfelder werden beschriftet und Betraege als Geld formatiert.
 */

type Localized = Record<Locale, string>;
type AlertText = { title: Localized; text: Localized };

/** Alle data.kind-Werte, die die Fachmodule senden (orders, payments, suppliers). */
export const ALERT_KINDS = [
  "amount_mismatch",
  "payment_amount_mismatch",
  "duplicate_payment",
  "duplicate_payment_refunded",
  "paid_after_cancellation_no_stock",
  "refunded_with_open_purchase_orders",
  "discount_max_uses_exceeded",
  "refund_failed",
  "dispute_created",
  "order_items_without_supplier",
] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

const mismatch: AlertText = {
  title: {
    de: "Gezahlter Betrag weicht vom Bestellwert ab",
    it: "L'importo pagato non corrisponde al totale dell'ordine",
    en: "Paid amount differs from the order total",
    fr: "Le montant payé diffère du total de la commande",
    es: "El importe pagado no coincide con el total del pedido",
  },
  text: {
    de: "Die Zahlung wurde nicht als Bezahlung der Bestellung verbucht. Bitte die Zahlung im Stripe-Dashboard prüfen und erstatten oder die Bestellung manuell klären.",
    it: "Il pagamento non è stato registrato come saldo dell'ordine. Verificare il pagamento nella dashboard Stripe e rimborsarlo oppure chiarire l'ordine manualmente.",
    en: "The payment was not booked against the order. Check the payment in the Stripe dashboard and refund it, or resolve the order manually.",
    fr: "Le paiement n'a pas été imputé à la commande. Vérifiez le paiement dans le tableau de bord Stripe et remboursez-le, ou régularisez la commande manuellement.",
    es: "El pago no se ha registrado como pago del pedido. Compruebe el pago en el panel de Stripe y reembólselo, o resuelva el pedido manualmente.",
  },
};

const ALERTS: Record<AlertKind, AlertText> = {
  amount_mismatch: mismatch,
  payment_amount_mismatch: mismatch,
  duplicate_payment: {
    title: {
      de: "Zweite Zahlung zu einer bereits bezahlten Bestellung",
      it: "Secondo pagamento per un ordine già pagato",
      en: "Second payment for an order that is already paid",
      fr: "Second paiement pour une commande déjà payée",
      es: "Segundo pago de un pedido ya pagado",
    },
    text: {
      de: "Die Zahlung ist erfasst, hat aber nichts ausgelöst. Bitte die doppelte Zahlung über Stripe erstatten.",
      it: "Il pagamento è stato registrato ma non ha avviato alcuna operazione. Rimborsare il pagamento doppio tramite Stripe.",
      en: "The payment is recorded but triggered nothing. Please refund the duplicate payment via Stripe.",
      fr: "Le paiement est enregistré mais n'a rien déclenché. Veuillez rembourser le paiement en double via Stripe.",
      es: "El pago está registrado pero no ha iniciado ninguna acción. Reembolse el pago duplicado a través de Stripe.",
    },
  },
  duplicate_payment_refunded: {
    title: {
      de: "Doppelte Zahlung wurde erstattet",
      it: "Il pagamento doppio è stato rimborsato",
      en: "Duplicate payment has been refunded",
      fr: "Le paiement en double a été remboursé",
      es: "El pago duplicado se ha reembolsado",
    },
    text: {
      de: "Die Bestellung bleibt bezahlt und wird wie gewohnt beliefert; Bestand, Rechnung und Lieferantenbestellungen sind unverändert. Keine weitere Aktion nötig.",
      it: "L'ordine resta pagato e viene evaso normalmente; giacenza, fattura e ordini al fornitore restano invariati. Nessuna azione necessaria.",
      en: "The order remains paid and will be fulfilled as usual; stock, invoice and supplier orders are unchanged. No further action is needed.",
      fr: "La commande reste payée et sera livrée normalement ; le stock, la facture et les commandes fournisseur restent inchangés. Aucune action supplémentaire n'est nécessaire.",
      es: "El pedido sigue pagado y se entregará con normalidad; el stock, la factura y los pedidos a proveedores no cambian. No se requiere ninguna acción.",
    },
  },
  paid_after_cancellation_no_stock: {
    title: {
      de: "Zahlung nach Stornierung – Ware nicht mehr verfügbar",
      it: "Pagamento dopo l'annullamento – merce non più disponibile",
      en: "Payment after cancellation – items no longer in stock",
      fr: "Paiement après annulation – articles plus disponibles",
      es: "Pago tras la cancelación – artículos ya no disponibles",
    },
    text: {
      de: "Die Bestellung bleibt storniert, die Zahlung ist erfasst. Bitte den Betrag in der Verwaltung erstatten oder die Ware nachbeschaffen.",
      it: "L'ordine resta annullato, il pagamento è registrato. Rimborsare l'importo dall'amministrazione oppure riapprovvigionare la merce.",
      en: "The order stays cancelled and the payment is recorded. Refund the amount in the back office or restock the items.",
      fr: "La commande reste annulée, le paiement est enregistré. Remboursez le montant depuis l'administration ou réapprovisionnez les articles.",
      es: "El pedido sigue cancelado y el pago está registrado. Reembolse el importe desde la administración o reponga los artículos.",
    },
  },
  refunded_with_open_purchase_orders: {
    title: {
      de: "Vollständig erstattet, aber Lieferantenbestellungen noch offen",
      it: "Rimborso totale, ma ordini al fornitore ancora aperti",
      en: "Fully refunded, but supplier orders are still open",
      fr: "Remboursement total, mais commandes fournisseur encore ouvertes",
      es: "Reembolso total, pero hay pedidos a proveedores abiertos",
    },
    text: {
      de: "Bitte die genannten Lieferantenbestellungen beim Lieferanten stornieren und in der Verwaltung als storniert markieren.",
      it: "Annullare presso il fornitore gli ordini indicati e contrassegnarli come annullati nell'amministrazione.",
      en: "Please cancel the listed supplier orders with the supplier and mark them as cancelled in the back office.",
      fr: "Veuillez annuler les commandes indiquées auprès du fournisseur et les marquer comme annulées dans l'administration.",
      es: "Cancele con el proveedor los pedidos indicados y márquelos como cancelados en la administración.",
    },
  },
  discount_max_uses_exceeded: {
    title: {
      de: "Rabattcode häufiger eingelöst als vorgesehen",
      it: "Codice sconto utilizzato più volte del previsto",
      en: "Discount code redeemed more often than allowed",
      fr: "Code de réduction utilisé plus souvent que prévu",
      es: "Código de descuento canjeado más veces de lo previsto",
    },
    text: {
      de: "Die Zahlung war bereits erfolgt und wurde angenommen. Bitte den Rabattcode prüfen und bei Bedarf deaktivieren.",
      it: "Il pagamento era già avvenuto ed è stato accettato. Verificare il codice sconto e, se necessario, disattivarlo.",
      en: "The payment had already been made and was accepted. Please review the discount code and deactivate it if needed.",
      fr: "Le paiement avait déjà été effectué et a été accepté. Vérifiez le code de réduction et désactivez-le si nécessaire.",
      es: "El pago ya se había realizado y se ha aceptado. Revise el código de descuento y desactívelo si es necesario.",
    },
  },
  refund_failed: {
    title: {
      de: "Erstattung fehlgeschlagen",
      it: "Rimborso non riuscito",
      en: "Refund failed",
      fr: "Échec du remboursement",
      es: "Reembolso fallido",
    },
    text: {
      de: "Stripe konnte die Erstattung nicht ausführen. Der Kunde hat das Geld nicht erhalten – bitte Ursache im Stripe-Dashboard prüfen und erneut erstatten.",
      it: "Stripe non ha potuto eseguire il rimborso. Il cliente non ha ricevuto l'importo: verificare la causa nella dashboard Stripe e ripetere il rimborso.",
      en: "Stripe could not complete the refund. The customer has not received the money – check the cause in the Stripe dashboard and refund again.",
      fr: "Stripe n'a pas pu effectuer le remboursement. Le client n'a pas reçu l'argent : vérifiez la cause dans le tableau de bord Stripe et relancez le remboursement.",
      es: "Stripe no ha podido realizar el reembolso. El cliente no ha recibido el dinero: compruebe la causa en el panel de Stripe y repita el reembolso.",
    },
  },
  dispute_created: {
    title: {
      de: "Zahlung wurde vom Karteninhaber angefochten (Dispute)",
      it: "Pagamento contestato dal titolare della carta (dispute)",
      en: "Payment disputed by the cardholder",
      fr: "Paiement contesté par le titulaire de la carte (litige)",
      es: "Pago disputado por el titular de la tarjeta",
    },
    text: {
      de: "Bitte bis zur genannten Frist im Stripe-Dashboard Nachweise einreichen (Bestellung, Versandbeleg, Kommunikation).",
      it: "Presentare le prove nella dashboard Stripe entro il termine indicato (ordine, prova di spedizione, comunicazioni).",
      en: "Please submit evidence in the Stripe dashboard before the stated deadline (order, proof of shipment, communication).",
      fr: "Veuillez soumettre les preuves dans le tableau de bord Stripe avant l'échéance indiquée (commande, preuve d'expédition, échanges).",
      es: "Presente las pruebas en el panel de Stripe antes del plazo indicado (pedido, justificante de envío, comunicaciones).",
    },
  },
  order_items_without_supplier: {
    title: {
      de: "Bestellpositionen ohne Lieferant",
      it: "Articoli dell'ordine senza fornitore",
      en: "Order items without a supplier",
      fr: "Articles de commande sans fournisseur",
      es: "Artículos del pedido sin proveedor",
    },
    text: {
      de: "Diese Positionen wurden an keinen Lieferanten übermittelt und müssen manuell beschafft werden.",
      it: "Questi articoli non sono stati trasmessi ad alcun fornitore e devono essere procurati manualmente.",
      en: "These items were not forwarded to any supplier and must be sourced manually.",
      fr: "Ces articles n'ont été transmis à aucun fournisseur et doivent être approvisionnés manuellement.",
      es: "Estos artículos no se han enviado a ningún proveedor y deben gestionarse manualmente.",
    },
  },
};

const FIELD_LABELS: Record<string, Localized> = {
  orderNumber: { de: "Bestellung", it: "Ordine", en: "Order", fr: "Commande", es: "Pedido" },
  expectedCents: { de: "Bestellwert", it: "Totale ordine", en: "Order total", fr: "Total de la commande", es: "Total del pedido" },
  receivedCents: { de: "Gezahlt", it: "Pagato", en: "Paid", fr: "Payé", es: "Pagado" },
  paidCents: { de: "Gezahlt", it: "Pagato", en: "Paid", fr: "Payé", es: "Pagado" },
  amountCents: { de: "Betrag", it: "Importo", en: "Amount", fr: "Montant", es: "Importe" },
  currency: { de: "Währung", it: "Valuta", en: "Currency", fr: "Devise", es: "Moneda" },
  code: { de: "Rabattcode", it: "Codice sconto", en: "Discount code", fr: "Code de réduction", es: "Código de descuento" },
  usedCount: { de: "Eingelöst", it: "Utilizzi", en: "Redeemed", fr: "Utilisations", es: "Canjes" },
  maxUses: { de: "Höchstzahl", it: "Limite", en: "Limit", fr: "Limite", es: "Límite" },
  purchaseOrders: { de: "Lieferantenbestellungen", it: "Ordini al fornitore", en: "Supplier orders", fr: "Commandes fournisseur", es: "Pedidos a proveedores" },
  items: { de: "Positionen", it: "Articoli", en: "Items", fr: "Articles", es: "Artículos" },
  reason: { de: "Grund", it: "Motivo", en: "Reason", fr: "Motif", es: "Motivo" },
  failureReason: { de: "Fehlergrund", it: "Motivo dell'errore", en: "Failure reason", fr: "Motif de l'échec", es: "Motivo del fallo" },
  status: { de: "Status", it: "Stato", en: "Status", fr: "Statut", es: "Estado" },
  evidenceDueBy: { de: "Frist für Nachweise", it: "Scadenza per le prove", en: "Evidence due by", fr: "Échéance des preuves", es: "Plazo para las pruebas" },
};

/** Technische Kennungen: am Ende der Liste und unveraendert beschriftet. */
const TECHNICAL_FIELDS = new Set([
  "orderId",
  "paymentId",
  "refundId",
  "sessionId",
  "disputeId",
  "chargeId",
  "stripePaymentIntentId",
  "stripeRefundId",
  "stripeStatus",
  "previousStatus",
]);

export function isAlertKind(value: unknown): value is AlertKind {
  return typeof value === "string" && (ALERT_KINDS as readonly string[]).includes(value);
}

export function alertText(kind: AlertKind, locale: Locale): { title: string; text: string } {
  const entry = ALERTS[kind];
  return { title: entry.title[locale], text: entry.text[locale] };
}

function describeValue(key: string, value: unknown, locale: Locale): string {
  if (typeof value === "number" && Number.isInteger(value) && /Cents$/.test(key)) return formatMoney(value, locale);
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    return value
      .map((entry) => {
        if (entry === null || typeof entry !== "object") return String(entry);
        const row = entry as Record<string, unknown>;
        // Bestellpositionen: "2 x Name - Variante (SKU)".
        if (typeof row.quantity === "number" && typeof row.name === "string") {
          const title = typeof row.variantTitle === "string" && row.variantTitle !== "" ? `${row.name} - ${row.variantTitle}` : row.name;
          return `${row.quantity} x ${title}${typeof row.sku === "string" ? ` (${row.sku})` : ""}`;
        }
        return JSON.stringify(entry);
      })
      .join(", ");
  }
  return JSON.stringify(value) ?? String(value);
}

/**
 * Datenfelder einer Systemmeldung als "Beschriftung: Wert"-Zeilen: zuerst die fachlichen Felder
 * (uebersetzt, Betraege formatiert), danach die technischen Kennungen fuer die Fehlersuche.
 */
export function alertDetailLines(data: Record<string, unknown>, locale: Locale): string[] {
  const business: string[] = [];
  const technical: string[] = [];
  for (const [key, value] of Object.entries(data)) {
    if (key === "subject" || key === "message" || key === "kind") continue;
    if (value === undefined || value === null || value === "") continue;
    const label = FIELD_LABELS[key]?.[locale] ?? key;
    const line = `${label}: ${describeValue(key, value, locale)}`;
    if (TECHNICAL_FIELDS.has(key)) technical.push(line);
    else business.push(line);
  }
  return [...business, ...technical];
}
