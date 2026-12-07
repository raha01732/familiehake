// /workspace/familiehake/src/lib/env.ts
import { z } from "zod";

const baseSchema = z.object({
  NEXT_PUBLIC_APP_URL: z.string().url().optional(),
  // Anzeigename der App (Header, Titel, E-Mails, ICS-Export). Default: "Hearth".
  NEXT_PUBLIC_APP_NAME: z.string().min(1).optional(),
  // Kontakt-E-Mail des Betreibers (Rechtstexte). Default: "ralf@familiehake.de".
  NEXT_PUBLIC_CONTACT_EMAIL: z.string().email().optional(),
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: z.string().min(1).optional(),
  CLERK_PUBLISHABLE_KEY: z.string().min(1).optional(),
  CLERK_SECRET_KEY: z.string().min(1).optional(),
  // Svix-Signing-Secret des Clerk-Webhooks (/api/webhooks/clerk)
  CLERK_WEBHOOK_SIGNING_SECRET: z.string().min(1).optional(),
  NEXT_PUBLIC_CLERK_SIGN_IN_URL: z.string().min(1).optional(),
  NEXT_PUBLIC_CLERK_FRONTEND_API: z.string().min(1).optional(),
  NEXT_PUBLIC_SUPABASE_URL: z.string().url().optional(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1).optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).optional(),
  PRIMARY_SUPERADMIN_ID: z.string().min(1).optional(),
  // Optional
  SENTRY_DSN: z.string().optional(),
  SENTRY_ENVIRONMENT: z.string().optional(),
  PREVIEW_USER: z.string().optional(),
  PREVIEW_PASS: z.string().optional(),
  // Wartungsmodus: "true" leitet alle Seiten (außer Health/Cron/QStash) auf /maintenance um.
  // Wird direkt in middleware.ts aus process.env gelesen (Edge-Runtime), hier nur zur Validierung.
  MAINTENANCE_MODE: z.string().optional(),
  SENTRY_API_TOKEN: z.string().optional(),
  SENTRY_ORG_SLUG: z.string().optional(),
  SENTRY_PROJECT_SLUG: z.string().optional(),
  UPSTASH_REDIS_REST_URL: z.string().optional(),
  UPSTASH_REDIS_REST_TOKEN: z.string().optional(),
  NEXT_PUBLIC_POSTHOG_KEY: z.string().optional(),
  NEXT_PUBLIC_POSTHOG_HOST: z.string().optional(),
  FINANCE_ENCRYPTION_KEY: z.string().min(16).optional(),
  JOURNAL_ENCRYPTION_KEY: z.string().min(16).optional(),
  CALENDAR_ENCRYPTION_KEY: z.string().min(16).optional(),
  // Nutrition tool
  SPOONACULAR_API_KEY: z.string().min(1).optional(),
  GEMINI_API_KEY: z.string().min(1).optional(),
  GEMINI_MODEL: z.string().min(1).optional(),
  TAVILY_API_KEY: z.string().min(1).optional(),
  RESEND_API_KEY: z.string().min(1).optional(),
  // Absender für automatische Mails. Erlaubt reine Adresse oder "Name <adresse>".
  NOTIFICATION_EMAIL_FROM: z.string().min(1).optional(),
  // Eigener Absender für Infomails aus dem Systemnachrichten-Tool.
  // Fällt auf NOTIFICATION_EMAIL_FROM zurück, wenn nicht gesetzt.
  SYSTEM_MESSAGE_EMAIL_FROM: z.string().min(1).optional(),
  CRON_SECRET: z.string().min(1).optional(),
  // Vorbereitet, standardmäßig aus: "true" aktiviert den Cron /api/cron/archive-dienstplan
  DIENSTPLAN_AUTO_ARCHIVE: z.string().min(1).optional(),
  // Aufräumen von Benachrichtigungen (Tage bis zur Archivierung)
  NOTIFICATIONS_READ_RETENTION_DAYS: z.string().min(1).optional(),
  NOTIFICATIONS_UNREAD_RETENTION_DAYS: z.string().min(1).optional(),
  // QStash (Upstash) – zeitgenauer Versand geplanter Systemnachrichten
  QSTASH_TOKEN: z.string().min(1).optional(),
  QSTASH_CURRENT_SIGNING_KEY: z.string().min(1).optional(),
  QSTASH_NEXT_SIGNING_KEY: z.string().min(1).optional(),
});

const requiredInProduction = [
  "NEXT_PUBLIC_APP_URL",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "PRIMARY_SUPERADMIN_ID",
  "FINANCE_ENCRYPTION_KEY",
  "JOURNAL_ENCRYPTION_KEY",
  "CALENDAR_ENCRYPTION_KEY",
] as const;

type Env = z.infer<typeof baseSchema> &
  Partial<Record<(typeof requiredInProduction)[number], string>>;

let _env: Env | null = null;

export function isPreviewEnvironment() {
  return process.env.VERCEL_ENV === "preview";
}

export function isProductionEnvironment() {
  // NODE_ENV wird von `next build` immer auf "production" gesetzt (auch im CI).
  // Nur VERCEL_ENV unterscheidet zuverlässig echte Deployments von CI-Builds.
  return process.env.VERCEL_ENV === "production";
}

export function getClerkPublishableKey(input?: {
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?: string;
  CLERK_PUBLISHABLE_KEY?: string;
}) {
  const nextPublicKey =
    input?.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
  const clerkKey = input?.CLERK_PUBLISHABLE_KEY ?? process.env.CLERK_PUBLISHABLE_KEY;
  return nextPublicKey || clerkKey || undefined;
}

export function env() {
  if (_env) return _env;
  const parsed = baseSchema.safeParse(process.env);
  if (!parsed.success) {
    // Schöne Fehlermeldung mit Liste fehlender Vars
    const issues = parsed.error.issues.map(i => `- ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`❌ Environment variables invalid/missing:\n${issues}`);
  }
  const data = parsed.data as Record<string, string | undefined>;
  const isProduction = isProductionEnvironment();

  const missingRequired = requiredInProduction.filter((key) => !data[key]);
  if (isProduction && missingRequired.length > 0) {
    const issues = missingRequired
      .map((key) => `- ${key}: Missing in production environment`)
      .join("\n");
    throw new Error(`❌ Environment variables invalid/missing:\n${issues}`);
  }

  if (!isProduction && missingRequired.length > 0) {
    console.warn(
      `⚠️ Missing env vars in local/preview mode: ${missingRequired.join(", ")}. Features depending on them are disabled.`
    );
  }

  const hasPublishableKey = Boolean(getClerkPublishableKey(data));
  const hasSecretKey = Boolean(data.CLERK_SECRET_KEY);

  if (hasPublishableKey !== hasSecretKey) {
    throw new Error(
      "❌ Clerk-Konfiguration unvollständig: (NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY oder CLERK_PUBLISHABLE_KEY) und CLERK_SECRET_KEY müssen entweder beide gesetzt oder beide leer sein."
    );
  }

  _env = data as Env;
  return _env;
}
