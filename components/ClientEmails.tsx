"use client";
import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Job } from "@/lib/types";
import { svcLabel } from "@/lib/domain";

export interface CMail { id: string; mailbox: string; folder: "inbox" | "sent"; from_addr: string; from_name: string; to_addr: string[]; cc_addr: string[]; subject: string; sent_at: string; has_att: boolean; counterpart: string[]; client_id: string | null; job_id: string | null; state: string; private: boolean }
interface Full { html: string; text: string; references: string[]; attachments: { i: number; name: string; size: number }[] }

const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
export const mailWhen = (t: string) => {
  const d = new Date(t), now = new Date();
  if (d.toDateString() === now.toDateString()) return `Today ${d.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" })}`;
  return d.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
};

/** "Emails with this client" on the client page. The database only returns the emails this person may see. */
export default function ClientEmails({ clientId, supabase, isMaster, canSend, jobs, onOpenJob, say }: {
  clientId: string; supabase: SupabaseClient; isMaster: boolean; canSend: boolean; jobs: Job[]; onOpenJob: (j: Job) => void; say: (m: string, e?: boolean) => void;
}) {
  const [rows, setRows] = useState<CMail[] | null>(null);
  const [missing, setMissing] = useState(false);
  const [show, setShow] = useState<"all" | "inbox" | "sent">("all");
  const [open, setOpen] = useState<string | null>(null);
  const [full, setFull] = useState<Record<string, Full | { error: string }>>({});
  const [reply, setReply] = useState<{ id: string; to: string; cc: string; body: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("client_mail").select("*").eq("client_id", clientId).eq("state", "matched").order("sent_at", { ascending: false }).limit(200);
    if (error) { setMissing(true); setRows([]); return; }
    // (When a master admin views the portal as someone else, private emails are left out here too.)
    setRows(((data as CMail[] | null) ?? []).filter((m) => isMaster || !m.private));
  }, [supabase, clientId, isMaster]);
  useEffect(() => { load(); }, [load]);

  async function expand(id: string) {
    if (open === id) { setOpen(null); return; }
    setOpen(id); setReply(null);
    if (full[id]) return;
    const r = await fetch(`/api/client-mail?id=${id}`); const d = await r.json().catch(() => ({}));
    setFull((f) => ({ ...f, [id]: r.ok ? d as Full : { error: d.error ?? "Couldn't open this email." } }));
  }
  async function post(body: Record<string, unknown>) {
    setBusy(true);
    const r = await fetch("/api/client-mail", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { say(d.error ?? "That didn't work. Try again.", true); return null; }
    return d;
  }
  async function sendReply(m: CMail) {
    if (!reply) return;
    const f = full[m.id]; const quote = f && "text" in f ? f.text : "";
    const d = await post({ a: "reply", id: m.id, to: reply.to, cc: reply.cc, body: reply.body, quote, references: f && "references" in f ? f.references : [] });
    if (d) { say(`Reply sent from ${m.mailbox}`); setReply(null); }
  }

  if (missing) return null;
  const list = (rows ?? []).filter((m) => show === "all" || m.folder === show);
  const nIn = (rows ?? []).filter((m) => m.folder === "inbox").length;
  const jobOf = (id: string | null) => (id ? jobs.find((j) => j.id === id) : undefined);
  return (
    <div className="panel cmail" id="cl-emails">
      <div className="ph"><h2>Emails with this client{rows?.length ? ` (${rows.length})` : ""}</h2>
        <span className="note">To and from this client&apos;s email addresses, in the connected mailboxes</span></div>
      {rows === null ? <div className="empty">Loading…</div> : !rows.length ? <div className="empty">No emails found yet. New emails show here within a few minutes.</div> : <>
        <div className="cmtabs">{([["all", `All ${rows.length}`], ["inbox", `Received ${nIn}`], ["sent", `Sent ${rows.length - nIn}`]] as const).map(([k, l]) =>
          <button key={k} type="button" className={show === k ? "on" : ""} onClick={() => setShow(k)}>{l}</button>)}</div>
        <ul className="cmlist">{list.map((m) => {
          const j = jobOf(m.job_id); const f = full[m.id];
          return <li key={m.id} className={open === m.id ? "on" : ""}>
            <button type="button" className="cmrow" onClick={() => expand(m.id)}>
              <span className="ico">{m.folder === "inbox" ? "📥" : "📤"}</span>
              <span className="main"><b>{m.private ? "🔒 " : ""}{m.subject || "(no subject)"}</b>
                <small>{m.folder === "inbox" ? <>From {m.from_name ? <b>{m.from_name}</b> : null} &lt;{m.from_addr}&gt; → {m.mailbox}</> : <>From {m.mailbox} → {m.to_addr.join(", ")}</>}{m.has_att ? " · 📎" : ""}</small></span>
              <span className="side"><small>{mailWhen(m.sent_at)}</small>{j ? <span className="mtag ok">{svcLabel(j.service)} {j.period}</span> : null}{m.private ? <span className="mtag warn">Private · team can&apos;t see</span> : null}</span>
            </button>
            {open === m.id ? <div className="cmbody">
              {!f ? <div className="note">Opening…</div> : "error" in f ? <div className="note" style={{ color: "var(--danger)" }}>{f.error}</div> : <>
                {f.html ? <iframe title={m.subject} sandbox="" srcDoc={f.html} className="cmframe" /> : <pre className="cmtext">{f.text}</pre>}
                {f.attachments.length ? <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>{f.attachments.map((a) => <a key={a.i} className="mtag box" href={`/api/client-mail?a=att&id=${m.id}&i=${a.i}`}>📄 {a.name} · {kb(a.size)}</a>)}</div> : null}
              </>}
              <div className="row" style={{ gap: 8, marginTop: 8 }}>
                {canSend ? <button type="button" className="primary" onClick={() => setReply({ id: m.id, to: (m.folder === "inbox" ? [m.from_addr] : m.to_addr).join(", "), cc: "", body: "" })}>↩ Reply</button> : null}
                {j ? <button type="button" onClick={() => onOpenJob(j)}>Open job</button> : null}
                {isMaster ? <button type="button" disabled={busy} onClick={async () => { if (await post({ a: "private", id: m.id, on: !m.private })) { say(m.private ? "The team can see this email again" : "Private: the team can't see this email"); load(); } }}>{m.private ? "🔓 Show to team" : "🔒 Make private"}</button> : null}
              </div>
              {reply?.id === m.id ? <div className="cmreply">
                <label className="f">To<input type="text" value={reply.to} onChange={(e) => setReply({ ...reply, to: e.target.value })} /></label>
                <label className="f">Cc<input type="text" value={reply.cc} onChange={(e) => setReply({ ...reply, cc: e.target.value })} /></label>
                <textarea rows={6} placeholder="Write your reply…" value={reply.body} onChange={(e) => setReply({ ...reply, body: e.target.value })} />
                <div className="row"><button type="button" className="link" onClick={() => setReply(null)}>Cancel</button><span style={{ flex: 1 }} />
                  <span className="note">Sent from {m.mailbox}, in the same email thread, with their email quoted below.</span>
                  <button type="button" className="primary" disabled={busy || !reply.body.trim() || !reply.to.trim()} onClick={() => sendReply(m)}>{busy ? "Sending…" : "Send reply"}</button></div>
              </div> : null}
            </div> : null}
          </li>;
        })}</ul>
      </>}
    </div>
  );
}
