// src/app/api/webhooks/clerk/route.ts
//
// Clerk-Webhook für Echtzeit-Sicherheitsalerts (statt 2×/Tag per Cron):
//   • session.created -> „Neue Anmeldung erkannt" (Audit + In-App + E-Mail)
//   • session.ended/removed/revoked -> Session-Status sofort nachziehen
//   • user.updated    -> Konto gesperrt/entsperrt (Clerks Brute-Force-Schutz)
//
//   • user.created    -> Audit + Hinweis an Admins (neue Registrierung)
//   • user.deleted    -> gespiegelte Daten & Rollen des Nutzers aufräumen
//
// Authentifizierung ausschließlich über die Svix-Signatur
// (CLERK_WEBHOOK_SIGNING_SECRET). Der Cron clerk-activity-sync bleibt als
// Sicherheitsnetz bestehen; beide teilen sich clerk_user_sessions /
// clerk_user_state, daher entstehen keine doppelten Alerts: eine Session
// wird per INSERT ... ON CONFLICT DO NOTHING „beansprucht".

import * as Sentry from "@sentry/nextjs";
import { clerkClient } from "@clerk/nextjs/server";
import { verifyWebhook } from "@clerk/nextjs/webhooks";
import { NextRequest, NextResponse } from "next/server";
import { mapClerkSession } from "@/lib/clerk-activity";
import {
  alertAccountLocked,
  alertNewLogin,
  auditAccountUnlocked,
} from "@/lib/clerk-activity-alerts";
import { logAudit } from "@/lib/audit";
import { listAdminUserIds } from "@/lib/cron-status-report";
import { notify } from "@/lib/notify";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DEAD_STATUSES = new Set(["ended", "revoked", "removed", "expired", "abandoned", "replaced"]);

function iso(ms: number | null): string | null {
  return ms != null ? new Date(ms).toISOString() : null;
}

function primaryEmail(u: any): string | null {
  const list = u?.email_addresses ?? u?.emailAddresses ?? [];
  const primaryId = u?.primary_email_address_id ?? u?.primaryEmailAddressId;
  const primary = list.find((e: any) => e.id === primaryId) ?? list[0];
  return primary?.email_address ?? primary?.emailAddress ?? null;
}

async function handleSessionCreated(data: any) {
  const userId: string | undefined = data?.user_id ?? data?.userId;
  if (!userId) return { handled: false, reason: "no_user" };

  // Webhook-Payload kann latest_activity enthalten; sonst frisch von Clerk holen.
  let raw = data;
  if (!(data?.latest_activity ?? data?.latestActivity)) {
    try {
      const client = await clerkClient();
      raw = await client.sessions.getSession(data.id);
    } catch {
      raw = data;
    }
  }
  const session = mapClerkSession(raw);
  if (!session.sessionId) return { handled: false, reason: "no_session" };

  const sb = createAdminClient();

  // Nutzer noch nie vom Cron gesehen (kein Zustand) -> nur Baseline, kein Alert.
  const { data: stateRow } = await sb
    .from("clerk_user_state")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle();

  // Atomar beanspruchen: nur der erste Schreiber (Webhook oder Cron) bekommt eine Zeile zurück.
  const { data: claimed, error } = await sb
    .from("clerk_user_sessions")
    .upsert(
      {
        session_id: session.sessionId,
        user_id: userId,
        status: session.status,
        browser: session.browser,
        device: session.device,
        ip_address: session.ipAddress,
        city: session.city,
        country: session.country,
        is_mobile: session.isMobile,
        last_active_at: iso(session.lastActiveAt),
        last_synced_at: new Date().toISOString(),
      },
      { onConflict: "session_id", ignoreDuplicates: true }
    )
    .select("session_id");
  if (error) throw new Error(error.message);

  const isNew = (claimed ?? []).length > 0;
  if (!isNew || !stateRow || DEAD_STATUSES.has(session.status)) {
    return { handled: true, alerted: false };
  }

  let email: string | null = primaryEmail(data?.user);
  if (!email) {
    try {
      const client = await clerkClient();
      email = primaryEmail(await client.users.getUser(userId));
    } catch {
      email = null;
    }
  }

  await alertNewLogin({ id: userId, email }, session);
  return { handled: true, alerted: true };
}

async function handleUserUpdated(data: any) {
  const userId: string | undefined = data?.id;
  if (!userId) return { handled: false, reason: "no_user" };

  const sb = createAdminClient();
  const { data: stateRow } = await sb
    .from("clerk_user_state")
    .select("locked")
    .eq("user_id", userId)
    .maybeSingle();

  // Ohne Baseline (Cron hat den Nutzer noch nie gesehen) nichts tun.
  if (!stateRow) return { handled: true, alerted: false };

  const locked = Boolean(data?.locked);
  const wasLocked = Boolean(stateRow.locked);
  if (locked === wasLocked) return { handled: true, alerted: false };

  // Zustand zuerst fortschreiben, damit Cron und Webhook nicht doppelt alarmieren.
  const { data: changed } = await sb
    .from("clerk_user_state")
    .update({ locked, last_synced_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("locked", wasLocked)
    .select("user_id");
  if ((changed ?? []).length === 0) return { handled: true, alerted: false };

  const user = { id: userId, email: primaryEmail(data) };
  if (locked) {
    await alertAccountLocked(user);
    return { handled: true, alerted: true };
  }
  await auditAccountUnlocked(user);
  return { handled: true, alerted: false };
}

async function handleSessionEnded(type: string, data: any) {
  const sessionId: string | undefined = data?.id;
  if (!sessionId) return { handled: false, reason: "no_session" };

  const status =
    type === "session.revoked" ? "revoked" : type === "session.removed" ? "removed" : "ended";
  const sb = createAdminClient();
  const { data: updated, error } = await sb
    .from("clerk_user_sessions")
    .update({ status, last_synced_at: new Date().toISOString() })
    .eq("session_id", sessionId)
    .select("user_id");
  if (error) throw new Error(error.message);

  if (type === "session.revoked" && (updated ?? []).length > 0) {
    const userId = updated![0].user_id as string;
    await logAudit({
      action: "session_revoked",
      actorUserId: userId,
      actorEmail: null,
      target: userId,
      detail: { sessionId },
    });
  }
  return { handled: true, updated: (updated ?? []).length };
}

async function handleUserCreated(data: any) {
  const userId: string | undefined = data?.id;
  if (!userId) return { handled: false, reason: "no_user" };

  const email = primaryEmail(data);
  await logAudit({
    action: "user_created",
    actorUserId: userId,
    actorEmail: email,
    target: userId,
    detail: { email },
  });

  const adminIds = await listAdminUserIds();
  await Promise.all(
    adminIds.map((uid) =>
      notify({
        userId: uid,
        kind: "security",
        title: "Neues Konto registriert",
        body: `Es wurde ein neues Konto angelegt${email ? `: ${email}` : ""}. Rechte in /admin vergeben bzw. prüfen, ob das erwartet war.`,
        link: "/admin",
      })
    )
  );
  return { handled: true, alerted: adminIds.length > 0 };
}

async function handleUserDeleted(data: any) {
  const userId: string | undefined = data?.id;
  if (!userId) return { handled: false, reason: "no_user" };

  const sb = createAdminClient();
  await logAudit({
    action: "user_deleted",
    actorUserId: userId,
    actorEmail: null,
    target: userId,
    detail: { source: "clerk_webhook" },
  });

  for (const table of ["clerk_user_sessions", "clerk_user_state", "user_roles"]) {
    const { error } = await sb.from(table).delete().eq("user_id", userId);
    if (error) throw new Error(`${table}: ${error.message}`);
  }
  return { handled: true };
}

export async function POST(req: NextRequest) {
  let evt;
  try {
    evt = await verifyWebhook(req);
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_signature" }, { status: 400 });
  }

  try {
    let result: Record<string, unknown> = { handled: false, reason: "ignored_event" };
    if (evt.type === "session.created") {
      result = await handleSessionCreated(evt.data);
    } else if (
      evt.type === "session.ended" ||
      evt.type === "session.removed" ||
      evt.type === "session.revoked"
    ) {
      result = await handleSessionEnded(evt.type, evt.data);
    } else if (evt.type === "user.updated") {
      result = await handleUserUpdated(evt.data);
    } else if (evt.type === "user.created") {
      result = await handleUserCreated(evt.data);
    } else if (evt.type === "user.deleted") {
      result = await handleUserDeleted(evt.data);
    }
    return NextResponse.json({ ok: true, type: evt.type, ...result });
  } catch (error) {
    Sentry.captureException(error, { tags: { webhook: "clerk", event: evt.type } });
    // 500 -> Clerk (Svix) wiederholt die Zustellung.
    return NextResponse.json({ ok: false, error: "processing_failed" }, { status: 500 });
  }
}
