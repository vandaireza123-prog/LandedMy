"use client";
import { supabase } from "./supabase";
import { uploadFile, type Side } from "./messages";
import type { QuoteLine } from "./quotes";

export interface Booking {
  shipment_id: string;
  request_id: string;
  job_ref: string | null;
  carrier: string | null;
  vessel: string | null;
  container_no: string | null;
  transport_doc_no: string | null;
  etd: string | null;
  eta: string | null;
  notes: string | null;
  confirmed_at: string | null;
}
export interface Milestone {
  key: "collected" | "export_cleared" | "departed" | "arrived" | "customs_cleared" | "delivered";
  position: number;
  done_on: string | null;
  expected_on: string | null;
  note: string | null;
}
export interface JobDocument {
  id: string;
  title: string;
  hint: string | null;
  needed_from: Side;
  status: "needed" | "uploaded" | "accepted" | "rejected";
  file_path: string | null;
  file_name: string | null;
  file_size: number | null;
  review_note: string | null;
}
export interface Invoice {
  number: string;
  currency: string;
  lines_json: QuoteLine[];
  total: number;
  due_on: string | null;
  file_path: string | null;
  file_name: string | null;
  status: "issued" | "paid";
  paid_on: string | null;
  issued_at: string;
}
export interface Job {
  booking: Booking | null;
  milestones: Milestone[];
  documents: JobDocument[];
  invoice: Invoice | null;
}

export const MILESTONE_LABEL: Record<Milestone["key"], string> = {
  collected: "Collected from the supplier",
  export_cleared: "Export cleared",
  departed: "Departed",
  arrived: "Arrived at the destination port",
  customs_cleared: "Customs cleared, duty and tax paid",
  delivered: "Delivered",
};

/** Booking, milestones, documents and invoice for one accepted request. Row-level security decides who may read. */
export async function getJob(requestId: string): Promise<Job> {
  const sb = supabase();
  const [b, d, i] = await Promise.all([
    sb.from("bookings").select("shipment_id,request_id,job_ref,carrier,vessel,container_no,transport_doc_no,etd,eta,notes,confirmed_at").eq("request_id", requestId).maybeSingle(),
    sb.from("shipment_documents").select("id,title,hint,needed_from,status,file_path,file_name,file_size,review_note").eq("request_id", requestId).order("position").order("created_at"),
    sb.from("partner_invoices").select("number,currency,lines_json,total,due_on,file_path,file_name,status,paid_on,issued_at").eq("request_id", requestId).maybeSingle(),
  ]);
  if (b.error) throw new Error(b.error.message);
  const booking = b.data as Booking | null;
  const m = booking ? await sb.from("shipment_milestones").select("key,position,done_on,expected_on,note").eq("shipment_id", booking.shipment_id).order("position") : { data: [] };
  return {
    booking,
    milestones: (m.data ?? []) as Milestone[],
    documents: (d.data ?? []) as JobDocument[],
    invoice: i.data ? ({ ...(i.data as Invoice), total: Number((i.data as Invoice).total) } as Invoice) : null,
  };
}

async function rpc(name: string, args: Record<string, unknown>) {
  const { error } = await supabase().rpc(name, args);
  if (error) throw new Error(error.message);
}

export const saveBooking = (requestId: string, data: Record<string, string>) => rpc("save_booking", { p_request: requestId, p_data: data });
export const setMilestone = (requestId: string, key: string, doneOn: string | null, expectedOn: string | null, note: string) =>
  rpc("set_milestone", { p_request: requestId, p_key: key, p_done_on: doneOn, p_expected_on: expectedOn, p_note: note });
export const addDocument = (requestId: string, title: string, neededFrom: Side) => rpc("add_document", { p_request: requestId, p_title: title, p_hint: null, p_needed_from: neededFrom });
export const reviewDocument = (documentId: string, accept: boolean, note: string) => rpc("review_document", { p_document: documentId, p_accept: accept, p_note: note });
export const markInvoicePaid = (requestId: string) => rpc("mark_invoice_paid", { p_request: requestId, p_paid_on: null });

export async function attachDocument(requestId: string, documentId: string, as: Side, file: File) {
  const path = await uploadFile(requestId, file);
  await rpc("attach_document", { p_document: documentId, p_as: as, p_path: path, p_name: file.name, p_size: file.size });
}

export async function issueInvoice(requestId: string, inv: { number: string; currency: string; lines: QuoteLine[]; due_on: string | null; file: File | null }) {
  const path = inv.file ? await uploadFile(requestId, inv.file) : null;
  await rpc("issue_invoice", {
    p_request: requestId,
    p_number: inv.number,
    p_currency: inv.currency,
    p_lines: inv.lines.map((l) => ({ label: l.label, amount: String(l.amount) })),
    p_due_on: inv.due_on,
    p_path: path,
    p_name: inv.file?.name ?? null,
  });
}

export interface PartnerInvoice {
  request_id: string;
  number: string;
  currency: string;
  total: number;
  due_on: string | null;
  status: "issued" | "paid";
  paid_on: string | null;
}
/** Every invoice the caller's partner has issued (row-level security limits it to their own). */
export async function partnerInvoices(): Promise<PartnerInvoice[]> {
  const { data, error } = await supabase().from("partner_invoices").select("request_id,number,currency,total,due_on,status,paid_on").order("issued_at", { ascending: false }).limit(500);
  if (error) throw new Error(error.message);
  return ((data ?? []) as PartnerInvoice[]).map((i) => ({ ...i, total: Number(i.total) }));
}

// ---- HQ ----
export interface HqShipment {
  id: string;
  ref: string | null;
  stage: string;
  company: string | null;
  contact: string | null;
  phone: string | null;
  email: string | null;
  from: string | null;
  to: string | null;
  mode: string | null;
  requested_at: string | null;
  updated_at: string;
  requests: number;
  open: number;
  quotes: number;
  messages: number;
  partner: string | null;
  booked_total: string | null;
  docs_waiting: number;
  invoice: string | null;
}
export interface HqPartner {
  id: string;
  name: string;
  active: boolean;
  is_test: boolean;
  members: number;
  invited: string[];
  requests: number;
  waiting: number;
  quoted: number;
  won: number;
  reply_hours: number | null;
}
export interface HqOverview {
  shipments: HqShipment[];
  partners: HqPartner[];
  customers: number;
  signups: number;
}
export interface HqDetail {
  shipment: { id: string; ref: string | null; stage: string; brief: import("./quotes").Brief | null; company: string | null; contact: string | null; phone: string | null; email: string | null; requested_at: string | null };
  requests: {
    id: string;
    partner: string;
    status: string;
    decline_reason: string | null;
    created_at: string;
    quote: { currency: string; total: number; lines: QuoteLine[]; transit_days: number | null; valid_until: string; status: string; created_at: string } | null;
    messages: { role: string; kind: string; body: string; file: string | null; masked: boolean; at: string }[];
  }[];
  events: { body: string; role: string; at: string }[];
}
export async function hqOverview(): Promise<HqOverview> {
  const { data, error } = await supabase().rpc("hq_overview");
  if (error) throw new Error(error.message);
  return data as HqOverview;
}
export async function hqShipment(id: string): Promise<HqDetail | null> {
  const { data, error } = await supabase().rpc("hq_shipment", { p_shipment: id });
  if (error) throw new Error(error.message);
  return data as HqDetail | null;
}
export const hqAddPartner = (name: string, email: string) => rpc("hq_add_partner", { p_name: name, p_email: email });
export const hqInvite = (partnerId: string, email: string) => rpc("hq_invite", { p_partner: partnerId, p_email: email });
export const hqSetPartner = (partnerId: string, active: boolean, isTest: boolean) => rpc("hq_set_partner", { p_partner: partnerId, p_active: active, p_is_test: isTest });
