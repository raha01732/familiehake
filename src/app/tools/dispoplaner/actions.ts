// src/app/tools/dispoplaner/actions.ts
"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { revalidatePath } from "next/cache";
import { currentUser } from "@clerk/nextjs/server";
import { canAccessRoute, getSessionInfo } from "@/lib/auth";
import { getRoleFromPublicMetadata } from "@/lib/clerk-role";
import { env } from "@/lib/env";

/** Nutzer mit Zugriff auf den Dispoplaner (Rolle laut access_rules). */
async function assertDispoAccess() {
  if (!(await canAccessRoute("tools/dispoplaner"))) throw new Error("FORBIDDEN_ROLE");
}

/**
 * Löschen ist – wie in der Oberfläche – nur Admins erlaubt:
 * Superadmin, Rolle "admin" (Supabase) oder Clerk-Metadata-Rolle "admin".
 */
async function assertDispoAdmin() {
  await assertDispoAccess();
  const session = await getSessionInfo();
  if (session.isSuperAdmin || session.roles.some((r) => r.name.toLowerCase() === "admin")) return;
  const user = await currentUser();
  const role = user ? getRoleFromPublicMetadata(user.publicMetadata) : null;
  if (user && (role === "admin" || user.id === env().PRIMARY_SUPERADMIN_ID)) return;
  throw new Error("FORBIDDEN_ADMIN_ONLY");
}

type ShowWithMovie = {
  start_time: string;
  movie: { runtime: number; pre_show: number | null } | null;
};

export async function addMovieAction(formData: FormData) {
  await assertDispoAccess();
  const title = String(formData.get("title") || "").trim();
  const runtime = Number(formData.get("runtime") || 0);
  const preShowRaw = formData.get("pre_show");
  const preShow = preShowRaw !== null && preShowRaw !== "" ? Number(preShowRaw) : 25;
  if (!title || runtime <= 0) return;
  const sb = createAdminClient();
  await sb.from("movies").insert({ title, runtime, pre_show: preShow });
  revalidatePath("/tools/dispoplaner");
}

export async function updateMovieAction(formData: FormData) {
  await assertDispoAccess();
  const id = Number(formData.get("id"));
  const title = String(formData.get("title") || "").trim();
  const runtime = Number(formData.get("runtime") || 0);
  const preShowRaw = formData.get("pre_show");
  const preShow = preShowRaw !== null && preShowRaw !== "" ? Number(preShowRaw) : 25;
  if (!id || !title || runtime <= 0) return;
  const sb = createAdminClient();
  await sb.from("movies").update({ title, runtime, pre_show: preShow }).eq("id", id);
  revalidatePath("/tools/dispoplaner");
}

export async function deleteMovieAction(formData: FormData) {
  await assertDispoAdmin();
  const id = Number(formData.get("id"));
  if (!id) return;
  const sb = createAdminClient();
  await sb.from("movies").delete().eq("id", id);
  revalidatePath("/tools/dispoplaner");
}

export async function addShowAction(formData: FormData) {
  await assertDispoAccess();
  const hall = Number(formData.get("hall"));
  const dateStr = String(formData.get("date"));
  const timeStr = String(formData.get("time"));
  const movieId = Number(formData.get("movie_id"));
  const version = String(formData.get("version") || "").trim();
  if (!hall || !dateStr || !timeStr || !movieId || !version) return;

  const startTime = new Date(`${dateStr}T${timeStr}`);
  const sb = createAdminClient();
  const { data: movieData } = await sb.from("movies").select("runtime, pre_show").eq("id", movieId).single();
  if (!movieData) return;

  const endTime = new Date(startTime.getTime() + (movieData.runtime + (movieData.pre_show ?? 25)) * 60000);

  // Conflict check: only same hall, check for time overlap
  const { data: existing } = await sb
    .from("shows")
    .select("start_time, movie:movies(runtime, pre_show)")
    .eq("hall", hall);

  for (const show of (existing as ShowWithMovie[] | null) ?? []) {
    const showStart = new Date(show.start_time);
    const showEnd = new Date(
      showStart.getTime() + ((show.movie?.runtime ?? 0) + (show.movie?.pre_show ?? 25)) * 60000
    );
    if (showStart < endTime && showEnd > startTime) return;
  }

  await sb.from("shows").insert({
    hall,
    start_time: startTime.toISOString(),
    movie_id: movieId,
    version,
  });
  revalidatePath("/tools/dispoplaner");
}

export async function deleteShowAction(formData: FormData) {
  await assertDispoAdmin();
  const id = Number(formData.get("id"));
  if (!id) return;
  const sb = createAdminClient();
  await sb.from("shows").delete().eq("id", id);
  revalidatePath("/tools/dispoplaner");
}
