// /workspace/familiehake/src/lib/cron-auth.ts
import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/**
 * Prüft den Bearer-Token eines Cron-Aufrufs.
 * Fehlt CRON_SECRET, wird nur in der lokalen Entwicklung durchgelassen –
 * in Preview/Production lehnt die Prüfung ab (fail-closed), damit die
 * öffentlich erreichbaren Cron-Routen nie versehentlich offen sind.
 */
export function isAuthorizedCronRequest(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    if (process.env.NODE_ENV === "development") return true;
    console.error("[cron-auth] CRON_SECRET fehlt – Cron-Aufruf abgelehnt.");
    return false;
  }

  const header = req.headers.get("authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
  return token !== null && safeEqual(token, expected);
}
