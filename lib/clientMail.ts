import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FetchMessageObject } from "imapflow";
import { boxes, withImap, sentPath, type Box } from "@/lib/mailboxes";
import { g, gj, idOf, mimeOf, uidOf } from "@/lib/graph";
import { REF_RE } from "@/lib/signature";

/** Client emails: reads the connected mailboxes (Inbox tab), and files each email with an outside address
 *  on the client it belongs to, in public.client_mail. Only headers are stored; the email stays in the mailbox. */

const FIRST_DAYS = 60;        // the first scan of a mailbox goes back this far
const PER_RUN = 300;          // emails per folder per run, so one run stays well inside the time limit

const lc = (s: string | undefined | null) => (s ?? "").trim().toLowerCase();
export const splitAddrs = (s: string | null | undefined) => (s ?? "").split(/[,;\s]+/).map(lc).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));

interface Head { uid: number; messageId: string; inReplyTo: string; from: { name: string; address: string }; to: string[]; cc: string[]; subject: string; date: string; att: boolean }
interface Row { mailbox: string; folder: "inbox" | "sent"; uid: number; message_id: string | null; from_addr: string; from_name: string; to_addr: string[]; cc_addr: string[]; subject: string; sent_at: string; has_att: boolean; counterpart: string[]; client_id: string | null; job_id: string | null; state: string; private: boolean }

function imapHead(m: FetchMessageObject): Head {
  const e = m.envelope; const f = e?.from?.[0];
  const list = (a?: { address?: string }[]) => (a ?? []).map((x) => lc(x.address)).filter(Boolean);
  const hasAtt = (n?: FetchMessageObject["bodyStructure"]): boolean => !!n && (n.disposition === "attachment" || (n.childNodes ?? []).some(hasAtt));
  return { uid: m.uid, messageId: e?.messageId ?? "", inReplyTo: e?.inReplyTo ?? "", from: { name: f?.name ?? "", address: lc(f?.address) },
    to: list(e?.to), cc: list(e?.cc), subject: e?.subject ?? "", date: new Date(e?.date ?? m.internalDate ?? Date.now()).toISOString(), att: hasAtt(m.bodyStructure) };
}

interface GM { id: string; subject?: string; receivedDateTime: string; hasAttachments?: boolean; internetMessageId?: string;
  from?: { emailAddress?: { name?: string; address?: string } }; toRecipients?: { emailAddress?: { address?: string } }[]; ccRecipients?: { emailAddress?: { address?: string } }[] }
const GSEL = "id,subject,from,toRecipients,ccRecipients,receivedDateTime,hasAttachments,internetMessageId";

/** New emails in one folder of one mailbox since the last scan. */
async function newHeads(b: Box, folder: "inbox" | "sent", st: { uidvalidity: number | null; last_uid: number | null } | undefined): Promise<{ heads: Head[]; validity: number | null; last: number | null }> {
  if (b.kind === "graph") {
    const sinceMs = st?.last_uid ? st.last_uid - (st.last_uid % 1000) : Date.now() - FIRST_DAYS * 864e5;
    const f = folder === "sent" ? "sentitems" : "inbox";
    const d = await gj<{ value: GM[] }>(b.user, `/mailFolders/${f}/messages?$select=${GSEL}&$top=${PER_RUN}&$orderby=receivedDateTime%20asc&$filter=${encodeURIComponent(`receivedDateTime ge ${new Date(sinceMs).toISOString()}`)}`);
    const heads = (d.value ?? []).map((m) => ({ uid: uidOf(m.receivedDateTime, m.id), messageId: m.internetMessageId ?? "", inReplyTo: "",
      from: { name: m.from?.emailAddress?.name ?? "", address: lc(m.from?.emailAddress?.address) },
      to: (m.toRecipients ?? []).map((x) => lc(x.emailAddress?.address)).filter(Boolean), cc: (m.ccRecipients ?? []).map((x) => lc(x.emailAddress?.address)).filter(Boolean),
      subject: m.subject ?? "", date: new Date(m.receivedDateTime).toISOString(), att: !!m.hasAttachments }));
    const last = heads.reduce((t, h) => Math.max(t, h.uid), st?.last_uid ?? 0) || null;
    return { heads, validity: null, last };
  }
  return withImap(b, async (c) => {
    const path = folder === "sent" ? await sentPath(c) : "INBOX";
    if (!path) return { heads: [], validity: st?.uidvalidity ?? null, last: st?.last_uid ?? null };
    const lock = await c.getMailboxLock(path);
    try {
      const box = c.mailbox && typeof c.mailbox !== "boolean" ? c.mailbox : null;
      const validity = box ? Number(box.uidValidity) : null;
      const same = st?.last_uid && st.uidvalidity === validity;
      let uids: number[];
      if (same) uids = ((await c.search({ uid: `${Number(st!.last_uid) + 1}:*` }, { uid: true })) || []).filter((u) => u > Number(st!.last_uid));
      else uids = (await c.search({ since: new Date(Date.now() - FIRST_DAYS * 864e5) }, { uid: true })) || [];
      uids = uids.sort((x, y) => x - y).slice(0, PER_RUN);
      const heads: Head[] = [];
      if (uids.length) for await (const m of c.fetch(uids.join(","), { uid: true, envelope: true, internalDate: true, bodyStructure: true }, { uid: true })) heads.push(imapHead(m));
      const last = uids.length ? uids[uids.length - 1] : same ? Number(st!.last_uid) : (box ? Number(box.uidNext) - 1 : null);
      return { heads, validity, last };
    } finally { lock.release(); }
  });
}

interface Ctx {
  internal: (a: string) => boolean;
  byAddr: Map<string, Set<string>>;                 // address -> client ids (from the client's email field)
  linked: Map<string, { client_id: string | null; ignore: boolean }>;
  jobByMsg: Map<string, { job_id: string; client_id: string }>;
  jobByRef: (hex: string) => Promise<{ id: string; client_id: string } | null>;
  rules: { kind: string; value: string }[];
}

export function isPrivate(rules: { kind: string; value: string }[], mailbox: string, from: string, subject: string) {
  const s = subject.toLowerCase();
  return rules.some((r) => {
    const v = r.value.toLowerCase();
    if (r.kind === "mailbox") return v === mailbox;
    if (r.kind === "subject") return !!v && s.includes(v);
    if (r.kind === "sender") return v.startsWith("*@") || v.startsWith("@") ? from.endsWith(v.replace(/^\*/, "")) : from === v;
    return false;
  });
}

async function classify(ctx: Ctx, b: Box, folder: "inbox" | "sent", h: Head): Promise<Row | null> {
  const side = folder === "inbox" ? [h.from.address] : [...h.to, ...h.cc];
  const counterpart = [...new Set(side.filter((a) => a && !ctx.internal(a)))];
  if (!counterpart.length) return null; // internal email: not a client email
  let client: string | null = null, job: string | null = null;
  const byMsg = ctx.jobByMsg.get(h.inReplyTo) ?? ctx.jobByMsg.get(h.messageId);
  if (byMsg) { client = byMsg.client_id; job = byMsg.job_id; }
  const ref = h.subject.match(REF_RE);
  if (!client && ref) { const j = await ctx.jobByRef(ref[1]); if (j) { client = j.client_id; job = j.id; } }
  let state = "matched";
  if (!client) {
    const ids = new Set<string>(); let ignored = 0;
    for (const a of counterpart) {
      const l = ctx.linked.get(a);
      if (l?.ignore) { ignored++; continue; }
      if (l?.client_id) { ids.add(l.client_id); continue; }
      for (const id of ctx.byAddr.get(a) ?? []) ids.add(id);
    }
    if (ids.size === 1) client = [...ids][0];
    else state = ignored === counterpart.length ? "hidden" : "unmatched";
  }
  return { mailbox: b.user, folder, uid: h.uid, message_id: h.messageId || null, from_addr: h.from.address, from_name: h.from.name.slice(0, 200),
    to_addr: h.to.slice(0, 30), cc_addr: h.cc.slice(0, 30), subject: h.subject.slice(0, 300), sent_at: h.date, has_att: h.att,
    counterpart, client_id: client, job_id: job, state, private: isPrivate(ctx.rules, b.user, h.from.address, h.subject) };
}

/** Scans every connected mailbox once (inbox and sent) and files the new emails. */
export async function scanClientMail(admin: SupabaseClient): Promise<{ filed: number; errors: string[] }> {
  const all = boxes();
  if (!all.length) return { filed: 0, errors: [] };
  const [cl, li, ru, pr, st] = await Promise.all([
    admin.from("clients").select("id, email"),
    admin.from("client_mail_addresses").select("address, client_id, ignore"),
    admin.from("client_mail_rules").select("kind, value"),
    admin.from("profiles").select("email"),
    admin.from("client_mail_sync").select("*"),
  ]);
  if (li.error || st.error) return { filed: 0, errors: ["Run database-update-client-mail.sql in Supabase first."] };
  const byAddr = new Map<string, Set<string>>();
  for (const c of (cl.data ?? []) as { id: string; email: string | null }[]) for (const a of splitAddrs(c.email)) { if (!byAddr.has(a)) byAddr.set(a, new Set()); byAddr.get(a)!.add(c.id); }
  const ours = new Set<string>([...all.map((b) => b.user), ...((pr.data ?? []) as { email: string }[]).map((p) => lc(p.email)),
    ...splitAddrs(process.env.MAIL_FROM), ...splitAddrs(process.env.MAIL_CC), ...splitAddrs(process.env.SMTP_USER)]);
  const ourDomains = new Set([...ours].map((a) => a.split("@")[1]).filter((d) => d && !/^(gmail|outlook|hotmail|yahoo|icloud|live|bigpond)\./.test(d)));
  const ctx: Ctx = {
    internal: (a) => ours.has(a) || ourDomains.has(a.split("@")[1] ?? "") || /^(no-?reply|mailer-daemon|postmaster)@/.test(a),
    byAddr,
    linked: new Map(((li.data ?? []) as { address: string; client_id: string | null; ignore: boolean }[]).map((x) => [x.address, { client_id: x.client_id, ignore: x.ignore }])),
    jobByMsg: new Map(),
    jobByRef: async (hex) => {
      const h = hex.toLowerCase();
      const { data } = await admin.from("jobs").select("id, client_id").gte("id", `${h}-0000-0000-0000-000000000000`).lte("id", `${h}-ffff-ffff-ffff-ffffffffffff`).limit(1);
      return (data?.[0] as { id: string; client_id: string } | undefined) ?? null;
    },
    rules: (ru.data ?? []) as { kind: string; value: string }[],
  };
  const state = new Map(((st.data ?? []) as { mailbox: string; folder: string; uidvalidity: number | null; last_uid: number | null }[]).map((s) => [`${s.mailbox}|${s.folder}`, s]));
  let filed = 0; const errors: string[] = [];
  for (const b of all) for (const folder of ["inbox", "sent"] as const) {
    try {
      const s = state.get(`${b.user}|${folder}`);
      const { heads, validity, last } = await newHeads(b, folder, s);
      // Emails that are replies to portal job emails go to that job.
      const ids = [...new Set(heads.flatMap((h) => [h.inReplyTo, h.messageId]).filter(Boolean))];
      if (ids.length) {
        const { data } = await admin.from("job_emails").select("message_id, job_id, jobs(client_id)").in("message_id", ids.slice(0, 500));
        for (const r of (data ?? []) as unknown as { message_id: string; job_id: string; jobs: { client_id: string } | null }[]) if (r.jobs) ctx.jobByMsg.set(r.message_id, { job_id: r.job_id, client_id: r.jobs.client_id });
      }
      const rows: Row[] = [];
      for (const h of heads) { const r = await classify(ctx, b, folder, h); if (r) rows.push(r); }
      if (rows.length) {
        const { error } = await admin.from("client_mail").upsert(rows, { onConflict: "mailbox,folder,uid", ignoreDuplicates: true });
        if (error) { errors.push(`${b.user}: ${error.message}`); continue; }
        filed += rows.length;
      }
      await admin.from("client_mail_sync").upsert({ mailbox: b.user, folder, uidvalidity: validity, last_uid: last, last_run: new Date().toISOString() });
    } catch (e) { errors.push((e as Error).message); }
  }
  return { filed, errors };
}

export function boxOf(address: string): Box | null { return boxes().find((b) => b.user === lc(address)) ?? null; }

/** The whole email, fetched from its mailbox. */
export async function fetchSource(b: Box, folder: "inbox" | "sent", uid: number): Promise<Buffer | null> {
  if (b.kind === "graph") { const id = await idOf(b.user, folder, uid); return id ? mimeOf(b.user, id) : null; }
  return withImap(b, async (c) => {
    const path = folder === "sent" ? await sentPath(c) : "INBOX";
    if (!path) return null;
    const lock = await c.getMailboxLock(path);
    try { const m = await c.fetchOne(String(uid), { uid: true, source: true }, { uid: true }); return m && m.source ? m.source : null; } finally { lock.release(); }
  });
}

/** Sends from a mailbox (Zoho/IMAP by SMTP, Microsoft 365 through Graph). */
export async function sendFrom(b: Box, mail: { to: string[]; cc?: string[]; subject: string; html: string; text: string; inReplyTo?: string; references?: string }) {
  const m = { from: { name: process.env.MAIL_NAME?.trim() || "Supertax", address: b.user }, ...mail, cc: mail.cc?.length ? mail.cc : undefined };
  if (b.kind === "graph") {
    const MailComposer = (await import("nodemailer/lib/mail-composer")).default;
    const mime: Buffer = await new MailComposer(m).compile().build();
    await g(b.user, "/sendMail", { method: "POST", headers: { "content-type": "text/plain" }, body: mime.toString("base64") });
    return;
  }
  const nodemailer = (await import("nodemailer")).default;
  const t = nodemailer.createTransport({ host: b.smtp, port: b.smtpPort, secure: b.smtpPort !== 587 && b.smtpPort !== 25, auth: { user: b.user, pass: b.pass }, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000 });
  await t.sendMail(m);
}
