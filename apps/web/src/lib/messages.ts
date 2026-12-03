"use client";
import { supabase } from "./supabase";

export type Side = "customer" | "partner";
export interface Message {
  id: number;
  request_id: string;
  sender_role: "customer" | "partner" | "hq";
  kind: "text" | "quote";
  body: string;
  masked: boolean;
  attachment_path: string | null;
  attachment_name: string | null;
  attachment_size: number | null;
  created_at: string;
}

const COLS = "id,request_id,sender_role,kind,body,masked,attachment_path,attachment_name,attachment_size,created_at";
const BUCKET = "shipment-files";
export const MAX_FILE = 10 * 1024 * 1024;
export const FILE_ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.csv,.xls,.xlsx,.doc,.docx";

export async function listThread(requestId: string): Promise<Message[]> {
  const { data, error } = await supabase().from("messages").select(COLS).eq("request_id", requestId).order("id").limit(500);
  if (error) throw new Error(error.message);
  return (data ?? []) as Message[];
}

/** How many messages from the other side arrived after this person last opened each thread. */
export async function unreadCounts(requestIds: string[], as: Side): Promise<Record<string, number>> {
  if (requestIds.length === 0) return {};
  const sb = supabase();
  const { data: u } = await sb.auth.getUser();
  if (!u.user) return {};
  const [msgs, reads] = await Promise.all([
    sb.from("messages").select("request_id,sender_role,created_at").in("request_id", requestIds).neq("sender_role", as).order("id", { ascending: false }).limit(1000),
    sb.from("message_reads").select("request_id,last_read_at").eq("user_id", u.user.id).eq("role", as).in("request_id", requestIds),
  ]);
  const seen: Record<string, string> = {};
  for (const r of (reads.data ?? []) as { request_id: string; last_read_at: string }[]) seen[r.request_id] = r.last_read_at;
  const out: Record<string, number> = {};
  for (const m of (msgs.data ?? []) as { request_id: string; created_at: string }[]) {
    if (!seen[m.request_id] || m.created_at > seen[m.request_id]) out[m.request_id] = (out[m.request_id] ?? 0) + 1;
  }
  return out;
}

/** Which threads have any message at all (so a partner's question shows up before they have quoted). */
export async function threadsWithMessages(requestIds: string[]): Promise<Set<string>> {
  if (requestIds.length === 0) return new Set();
  const { data } = await supabase().from("messages").select("request_id").in("request_id", requestIds).limit(1000);
  return new Set(((data ?? []) as { request_id: string }[]).map((m) => m.request_id));
}

export async function markRead(requestId: string, as: Side): Promise<void> {
  const sb = supabase();
  const { data: u } = await sb.auth.getUser();
  if (!u.user) return;
  await sb.from("message_reads").upsert({ request_id: requestId, user_id: u.user.id, role: as, last_read_at: new Date().toISOString() });
}

/** Puts a file in the conversation's private folder and returns its storage path. */
export async function uploadFile(requestId: string, file: File): Promise<string> {
  if (file.size > MAX_FILE) throw new Error("That file is over 10 MB. Please send a smaller one.");
  const safe = file.name.normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80) || "file";
  const path = `${requestId}/${crypto.randomUUID()}-${safe}`;
  const up = await supabase().storage.from(BUCKET).upload(path, file, { contentType: file.type || undefined, upsert: false });
  if (up.error) throw new Error(/mime|type/i.test(up.error.message) ? "That file type is not accepted. Send a PDF, image, Excel, Word or CSV file." : up.error.message);
  return path;
}

export async function postMessage(requestId: string, as: Side, body: string, file?: File | null): Promise<{ masked: boolean }> {
  const path = file ? await uploadFile(requestId, file) : null;
  const { data, error } = await supabase().rpc("post_message", { p_request: requestId, p_as: as, p_body: body, p_attachment_path: path, p_attachment_name: file?.name ?? null, p_attachment_size: file?.size ?? null });
  if (error) throw new Error(error.message);
  return data as { masked: boolean };
}

/** A short-lived private link to a shared file. */
export async function fileUrl(path: string): Promise<string> {
  const { data, error } = await supabase().storage.from(BUCKET).createSignedUrl(path, 300);
  if (error || !data) throw new Error(error?.message ?? "Could not open the file");
  return data.signedUrl;
}

export const fileSize = (n: number | null) => (n == null ? "" : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
