"use client";

import { useEffect, useSyncExternalStore } from "react";

/**
 * Bestellbezug fuer den Chat-Assistenten. Das Widget sitzt im Shop-Layout, die Bestellseite darunter: die Seite
 * meldet Bestellnummer und (bei Gaesten) Zugriffstoken ueber <AssistantOrderContext>, das Widget liest sie hier.
 * Der Token lebt nur im Arbeitsspeicher der Seite und geht ausschliesslich im JSON-Body an POST /api/assistant
 * (nie in eine Adresse, nie ins Log, nie in den Browser-Speicher).
 */
export type AssistantOrder = { orderNumber: string; orderAccessToken: string | null };

let current: AssistantOrder | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function setAssistantOrder(order: AssistantOrder | null): void {
  current = order;
  emit();
}

export function getAssistantOrder(): AssistantOrder | null {
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Aktueller Bestellbezug (null ausserhalb der Bestellseite). */
export function useAssistantOrder(): AssistantOrder | null {
  return useSyncExternalStore(subscribe, getAssistantOrder, () => null);
}

/** Felder fuer den Request-Body der Frage (leer ohne Bestellbezug). */
export function orderFields(order: AssistantOrder | null): { orderNumber?: string; orderAccessToken?: string } {
  if (!order) return {};
  return order.orderAccessToken ? { orderNumber: order.orderNumber, orderAccessToken: order.orderAccessToken } : { orderNumber: order.orderNumber };
}

/** Auf der Bestellseite einbinden; rendert nichts und raeumt beim Verlassen der Seite auf. */
export function AssistantOrderContext({ orderNumber, orderAccessToken }: { orderNumber: string; orderAccessToken: string | null }): null {
  useEffect(() => {
    setAssistantOrder({ orderNumber, orderAccessToken });
    return () => setAssistantOrder(null);
  }, [orderNumber, orderAccessToken]);
  return null;
}
