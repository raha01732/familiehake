// src/app/api/family-storage/upload/route.ts
// Upload in den geteilten Familien-Storage. Eigener Bucket "family-files"
// (nicht derselbe wie die persoenlichen Dateien) - der Zugriffsschutz laeuft
// hier komplett ueber unseren eigenen Code (Service-Role-Client, keine
// Storage-RLS), ein separater Bucket ist daher die einzige echte
// Sicherheitsgrenze zwischen privaten und geteilten Dateien.
import { canAccessRoute } from "@/lib/auth";
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { applyRateLimit } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function safeFileName(name: string) {
  const base = name.replace(/[/\\]/g, "_").replace(/\s+/g, " ").trim();
  return base.slice(0, 180) || "file";
}

function ymd(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return { y, m, d };
}

export async function POST(req: Request) {
  const rl = await applyRateLimit(req as any, "api:family-storage:upload");
  if (rl instanceof NextResponse) return rl;

  const { userId } = await auth();
  if (!userId) {
    return NextResponse.redirect(new URL("/", req.url), 302);
  }
  if (!(await canAccessRoute("tools/family-storage"))) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }

  try {
    const form = await req.formData();
    const file = form.get("file") as unknown as File | null;
    const folderIdRaw = form.get("folderId");
    const folderId =
      typeof folderIdRaw === "string" && folderIdRaw.trim().length > 0 ? folderIdRaw.trim() : null;

    if (!file) {
      return NextResponse.json({ ok: false, error: "missing_file" }, { status: 400 });
    }

    const fileName = safeFileName(file.name || "upload.bin");
    const contentType = file.type || "application/octet-stream";
    const size = typeof (file as any).size === "number" ? (file as any).size : undefined;

    const { y, m, d } = ymd();
    const rand = Math.random().toString(36).slice(2, 10);
    const ts = Date.now();
    const storagePath = `${y}/${m}/${d}/${ts}_${rand}_${fileName}`;

    const sb = createAdminClient();

    const { error: upErr } = await sb.storage.from("family-files").upload(storagePath, file, {
      contentType,
      upsert: false,
    });

    if (upErr) {
      return NextResponse.json({ ok: false, error: upErr.message }, { status: 500 });
    }

    const { error: dbErr } = await sb.from("family_files_meta").insert({
      storage_path: storagePath,
      file_name: fileName,
      file_size: size ?? null,
      mime_type: contentType || null,
      folder_id: folderId,
      created_by: userId,
      deleted_at: null,
    });

    if (dbErr) {
      await sb.storage.from("family-files").remove([storagePath]).catch(() => {});
      return NextResponse.json({ ok: false, error: dbErr.message }, { status: 500 });
    }

    try {
      await logAudit({
        action: "file_upload",
        actorUserId: userId,
        actorEmail: null,
        target: storagePath,
        detail: { file_name: fileName, content_type: contentType, size, folder_id: folderId, scope: "family" },
      });
    } catch {
      // Audit-Fehler nicht fatal
    }

    const to = new URL("/tools/family-storage", req.url);
    if (folderId) to.searchParams.set("folder", folderId);
    return NextResponse.redirect(to, 302);
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || "upload_failed" }, { status: 500 });
  }
}
