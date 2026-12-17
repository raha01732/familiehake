// /workspace/familiehake/src/app/api/errors/critical/route.ts
import * as Sentry from "@sentry/nextjs";
import { NextRequest, NextResponse } from "next/server";
import { logAudit } from "@/lib/audit";
import { getSessionInfo } from "@/lib/auth";
import { applyRateLimit } from "@/lib/ratelimit";

type CriticalErrorPayload = {
  message?: string;
  stack?: string | null;
  source?: string | null;
  severity?: string | null;
  url?: string | null;
  timestamp?: string | null;
  userAgent?: string | null;
};

const clip = (v: unknown, max: number): string | null =>
  typeof v === "string" ? v.slice(0, max) : null;

export async function POST(req: NextRequest) {
  const rateLimit = await applyRateLimit(req, "critical-errors");
  if (rateLimit instanceof NextResponse) {
    return rateLimit;
  }

  let payload: CriticalErrorPayload;
  try {
    payload = (await req.json()) as CriticalErrorPayload;
  } catch {
    payload = {};
  }

  const clerkEnabled = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);
  const session = clerkEnabled ? await getSessionInfo() : null;
  const errorMessage = clip(payload.message, 500) ?? "Unknown critical error";
  const supabaseConfigured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
  );

  Sentry.captureException(new Error(errorMessage));

  // Audit-Log nur für eingeloggte Nutzer beschreiben (kein Spam durch Anonyme);
  // an Sentry gemeldet wird weiterhin jeder Fehler.
  if (supabaseConfigured && session?.signedIn) {
    await logAudit({
      action: "critical_error",
      actorUserId: session?.signedIn ? session.userId : null,
      actorEmail: session?.signedIn ? session.email : null,
      target: clip(payload.url, 500),
      detail: {
        message: clip(payload.message, 500),
        stack: clip(payload.stack, 4000),
        source: clip(payload.source, 200),
        severity: clip(payload.severity, 50),
        timestamp: clip(payload.timestamp, 50),
        userAgent: clip(payload.userAgent, 300),
      },
    });
  } else {
    console.warn("critical_error audit skipped: Supabase env missing");
  }

  return NextResponse.json({ ok: true });
}
