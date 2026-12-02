/**
 * Laedt .env/.env.local wie der Next.js-Server (gleiche Reihenfolge und Regeln von @next/env).
 * Muss in jedem Skript als ERSTER Import stehen, damit nachfolgende Module die Variablen sehen.
 * Bereits gesetzte Umgebungsvariablen (z. B. aus Docker Compose oder systemd) werden nicht ueberschrieben.
 * NEXORA_SKIP_DOTENV=1 schaltet das Laden ab (Tests der Startpruefungen, rein umgebungsbasierter Betrieb).
 */
import nextEnv from "@next/env";

if (process.env.NEXORA_SKIP_DOTENV !== "1") nextEnv.loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production", { info: () => {}, error: console.error });
