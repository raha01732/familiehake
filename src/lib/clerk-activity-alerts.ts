// src/lib/clerk-activity-alerts.ts
//
// Gemeinsame Alert-Logik für neue Anmeldungen und Konto-Sperren. Wird vom
// Clerk-Webhook (sofort) und vom Cron clerk-activity-sync (Sicherheitsnetz)
// genutzt, damit beide identische Audit-Einträge und Benachrichtigungen erzeugen.

import { logAudit } from "@/lib/audit";
import { notify } from "@/lib/notify";
import type { AccountSession } from "@/lib/clerk-activity";

export type AlertUser = { id: string; email: string | null };

function locationLabel(s: AccountSession): string | null {
  const parts = [s.city, s.country].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : null;
}

export async function alertNewLogin(user: AlertUser, s: AccountSession): Promise<void> {
  const loc = locationLabel(s);
  await logAudit({
    action: "login_new_device",
    actorUserId: user.id,
    actorEmail: user.email,
    target: user.id,
    detail: {
      sessionId: s.sessionId,
      browser: s.browser,
      device: s.device,
      ipAddress: s.ipAddress,
      location: loc,
    },
  });
  await notify({
    userId: user.id,
    kind: "security",
    title: "Neue Anmeldung erkannt",
    body:
      `Es wurde eine neue Anmeldung bei deinem Konto festgestellt:\n` +
      `${s.browser} (${s.device})${loc ? ` aus ${loc}` : ""}.\n\n` +
      `Warst das nicht du? Ändere umgehend dein Passwort und melde fremde Geräte ab.`,
    link: "/",
  });
}

export async function alertAccountLocked(user: AlertUser): Promise<void> {
  await logAudit({
    action: "account_locked",
    actorUserId: user.id,
    actorEmail: user.email,
    target: user.id,
    detail: { reason: "clerk_lockout" },
  });
  await notify({
    userId: user.id,
    kind: "security",
    title: "Konto vorübergehend gesperrt",
    body:
      "Dein Konto wurde nach mehreren fehlgeschlagenen Anmeldeversuchen " +
      "vorübergehend gesperrt. Falls du das nicht warst, könnte jemand " +
      "versucht haben, sich anzumelden.",
    link: "/",
  });
}

export async function auditAccountUnlocked(user: AlertUser): Promise<void> {
  await logAudit({
    action: "account_unlocked",
    actorUserId: user.id,
    actorEmail: user.email,
    target: user.id,
    detail: { reason: "clerk_lockout_cleared" },
  });
}
