"use client";

import { useCallback, useSyncExternalStore } from "react";
import { COMPARE_STORAGE_KEY } from "@/lib/ui/routes";
import { parseCompareList, toggleCompareId, type ToggleOutcome } from "./compare-list";

/** Eigenes Ereignis: andere Komponenten derselben Seite aktualisieren sich sofort (storage feuert nur in anderen Tabs). */
const CHANGE_EVENT = "nexora:compare-change";
const EMPTY: string[] = [];

let cachedRaw: string | null | undefined;
let cachedIds: string[] = EMPTY;

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(COMPARE_STORAGE_KEY);
  } catch {
    // Privater Modus / gesperrter Speicher: Vergleich bleibt leer.
    return null;
  }
}

function snapshot(): string[] {
  const raw = readRaw();
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedIds = parseCompareList(raw);
  }
  return cachedIds;
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === COMPARE_STORAGE_KEY) onChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

export function writeCompareIds(ids: readonly string[]): boolean {
  try {
    if (ids.length === 0) window.localStorage.removeItem(COMPARE_STORAGE_KEY);
    else window.localStorage.setItem(COMPARE_STORAGE_KEY, JSON.stringify(ids));
    window.dispatchEvent(new Event(CHANGE_EVENT));
    return true;
  } catch {
    return false;
  }
}

/** Vergleichsliste mit Umschalten/Entfernen; auf dem Server (und vor dem Laden) leer. `ready` = Browserstand gelesen. */
export function useCompare(): { ids: string[]; ready: boolean; toggle: (productId: string) => ToggleOutcome; remove: (productId: string) => void; clear: () => void } {
  const ids = useSyncExternalStore(subscribe, snapshot, () => EMPTY);
  const ready = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const toggle = useCallback((productId: string) => {
    const outcome = toggleCompareId(snapshot(), productId);
    if (outcome.added || outcome.removed) writeCompareIds(outcome.ids);
    return outcome;
  }, []);
  const remove = useCallback((productId: string) => {
    writeCompareIds(snapshot().filter((id) => id !== productId.toLowerCase()));
  }, []);
  const clear = useCallback(() => {
    writeCompareIds([]);
  }, []);
  return { ids, ready, toggle, remove, clear };
}
