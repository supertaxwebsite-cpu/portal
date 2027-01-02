"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { BAS_KEYS, BAS_TEMPLATES, basVars, fillVars, type BasKey } from "@/lib/basEmail";
import { clientQueryAllowed } from "@/lib/domain";

/** Sends the standard "BAS documents request" to every job in the bulk queue, a batch at a time.
 *  Each email goes through the same route as the Send button on a job (POST /api/jobs/[id]/email),
 *  so it carries the job reference, is logged on the job, and the client's reply comes back to it. */

interface Row {
  job_id: string; campaign: string; sent_at: string | null; sent_to: string | null; error: string | null;
  job: { id: string; period: string; due_date: string | null; service: string; status: string; client_id: string } | null;
  client: { name: string; contact: string | null; email: string | null; practice: string | null; active: boolean | null } | null;
  emailed: boolean;
}
interface Mail { subject: string; body: string; to: string }
const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
const GAP_MS = 4000; // a few seconds between emails, to stay well under the mail server's hourly limit
const DAILY_CAP = 50; // the most emails this page sends in one day (Sydney time)
const sydDay = (t: string | Date) => new Date(t).toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" });

export default function BasBulkSend() {
  const sb = useMemo(() => createClient(), []);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [tpl, setTpl] = useState<Record<BasKey, { subject: string; body: string }>>(BAS_TEMPLATES);
  const [campaign, setCampaign] = useState("");
  const [batch, setBatch] = useState(DAILY_CAP);
  const [checked, setChecked] = useState(false);
  const [sending, setSending] = useState(false);
  const [msg, setMsg] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const stop = useRef(false);

  const load = useCallback(async () => {
    const [q, t] = await Promise.all([
      sb.from("bas_bulk_queue").select("job_id, campaign, sent_at, sent_to, error").order("added_at"),
      sb.from("email_templates").select("key, subject, body").in("key", BAS_KEYS),
    ]);
    if (q.error) { setMsg(`Couldn't read the queue: ${q.error.message}`); setRows([]); return; }
    const saved = new Map(((t.data ?? []) as { key: BasKey; subject: string; body: string }[]).map((x) => [x.key, x]));
    setTpl(Object.fromEntries(BAS_KEYS.map((k) => [k, { subject: saved.get(k)?.subject || BAS_TEMPLATES[k].subject, body: saved.get(k)?.body || BAS_TEMPLATES[k].body }])) as Record<BasKey, { subject: string; body: string }>);
    const q0 = (q.data ?? []) as Pick<Row, "job_id" | "campaign" | "sent_at" | "sent_to" | "error">[];
    const ids = q0.map((r) => r.job_id);
    const jobs = new Map<string, NonNullable<Row["job"]>>(), clients = new Map<string, NonNullable<Row["client"]>>(), emailed = new Set<string>();
    for (let i = 0; i < ids.length; i += 100) {
      const part = ids.slice(i, i + 100);
      const [j, e] = await Promise.all([
        sb.from("jobs").select("id, period, due_date, service, status, client_id").in("id", part),
        sb.from("job_emails").select("job_id").in("job_id", part).eq("direction", "out"),
      ]);
      for (const x of (j.data ?? []) as NonNullable<Row["job"]>[]) jobs.set(x.id, x);
      for (const x of (e.data ?? []) as { job_id: string }[]) emailed.add(x.job_id);
    }
    const cids = [...new Set([...jobs.values()].map((j) => j.client_id))];
    for (let i = 0; i < cids.length; i += 100) {
      const { data } = await sb.from("clients").select("id, name, contact, email, practice, active").in("id", cids.slice(i, i + 100));
      for (const c of (data ?? []) as (NonNullable<Row["client"]> & { id: string })[]) clients.set(c.id, c);
    }
    const all = q0.map((r) => { const job = jobs.get(r.job_id) ?? null; return { ...r, job, client: job ? clients.get(job.client_id) ?? null : null, emailed: emailed.has(r.job_id) }; });
    setRows(all);
    setCampaign((c) => c || all.find((r) => !r.sent_at)?.campaign || all[0]?.campaign || "");
  }, [sb]);
  useEffect(() => { load(); }, [load]);

  /** The same wording the job's client query form fills in for a first BAS request. */
  const mailFor = useCallback((r: Row): Mail | null => {
    if (!r.job || !r.client) return null;
    const v = basVars(r.job.period, r.job.due_date);
    if (!v) return null;
    const first = (r.client.contact ?? "").trim().split(/\s+/)[0] ?? "";
    const bv = { ...v, first_name: first || "there", client: r.client.name };
    return { subject: fillVars(tpl.bas_request.subject, bv), body: fillVars(tpl.bas_request.body, bv), to: (r.client.email ?? "").trim() };
  }, [tpl]);

  /** Why a queued job won't be sent, or "" when it's ready. */
  const problem = useCallback((r: Row): string => {
    if (r.sent_at) return "";
    if (!r.job || !r.client) return "Job or client not found";
    if (r.client.active === false) return "Client is inactive";
    if (!clientQueryAllowed(r.client)) return `Client is with ${r.client.practice}`;
    if (r.job.service !== "bas" || !basVars(r.job.period, r.job.due_date)) return "Not a quarterly BAS job";
    if (r.emailed) return "Already emailed from the portal";
    const to = (r.client.email ?? "").split(/[,;\s]+/).filter(Boolean);
    if (!to.length) return "No email on the client";
    if (to.some((a) => !EMAIL.test(a))) return "Email address looks wrong";
    return "";
  }, []);

  const list = (rows ?? []).filter((r) => r.campaign === campaign);
  const sent = list.filter((r) => r.sent_at);
  const ready = list.filter((r) => !r.sent_at && !problem(r));
  const blocked = list.filter((r) => !r.sent_at && problem(r));
  const today = sydDay(new Date());
  const sentToday = (rows ?? []).filter((r) => r.sent_at && sydDay(r.sent_at) === today).length;
  const leftToday = Math.max(0, DAILY_CAP - sentToday);
  const next = Math.min(batch, leftToday, ready.length);
  const campaigns = [...new Set((rows ?? []).map((r) => r.campaign))];
  const shown = list.find((r) => r.job_id === preview) ?? ready[0] ?? null;
  const shownMail = shown ? mailFor(shown) : null;

  async function sendBatch() {
    const todo = ready.slice(0, next);
    if (!todo.length) return;
    setSending(true); stop.current = false; setMsg("");
    let ok = 0;
    for (const r of todo) {
      if (stop.current) break;
      const m = mailFor(r)!;
      setMsg(`Sending ${ok + 1} of ${todo.length}: ${r.client!.name}…`);
      const res = await fetch(`/api/jobs/${r.job_id}/email`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ to: m.to, subject: m.subject, body: m.body, fileIds: [], clientQuery: true, markQuery: true, thread: false }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        await sb.from("bas_bulk_queue").update({ error: String(d.error ?? `HTTP ${res.status}`).slice(0, 500) }).eq("job_id", r.job_id);
        setMsg(`Stopped after ${ok} sent. ${r.client!.name} wasn't sent: ${d.error ?? `HTTP ${res.status}`}`);
        await load(); setSending(false); return;
      }
      await sb.from("bas_bulk_queue").update({ sent_at: new Date().toISOString(), sent_to: m.to, error: null }).eq("job_id", r.job_id);
      ok++;
      setRows((rs) => rs && rs.map((x) => (x.job_id === r.job_id ? { ...x, sent_at: new Date().toISOString(), sent_to: m.to } : x)));
      if (ok < todo.length) await new Promise((s) => setTimeout(s, GAP_MS));
    }
    setMsg(stop.current ? `Paused after ${ok} sent.` : `Done: ${ok} email${ok === 1 ? "" : "s"} sent.`);
    setChecked(false); await load(); setSending(false);
  }

  if (!rows) return <p className="muted">Loading…</p>;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div>
        <h1 style={{ margin: "0 0 4px" }}>BAS documents request: bulk send</h1>
        <p className="muted" style={{ margin: 0 }}>Each email is sent from the job, the same as its Send button: it&apos;s logged on the job, the job moves to Query with client, and the client&apos;s reply comes back to it.</p>
      </div>
      {campaigns.length > 1 ? <label>Batch list <select value={campaign} onChange={(e) => setCampaign(e.target.value)}>{campaigns.map((c) => <option key={c}>{c}</option>)}</select></label> : null}
      {!list.length ? <p className="muted">Nothing is queued{msg ? `. ${msg}` : "."}</p> : <>
        <div className="panel" style={{ padding: "12px 14px", display: "flex", gap: 24, flexWrap: "wrap" }}>
          <span><b>{list.length}</b> in the list</span><span><b>{sent.length}</b> sent</span><span><b>{ready.length}</b> ready to send</span>{blocked.length ? <span className="warntxt"><b>{blocked.length}</b> held back</span> : null}
        </div>
        {shown && shownMail ? <div className="panel" style={{ padding: "12px 14px" }}>
          <div className="muted" style={{ marginBottom: 6 }}>Preview for <b>{shown.client?.name}</b> (pick any client below to see theirs)</div>
          <div><b>To:</b> {shownMail.to || "—"}</div>
          <div><b>Subject:</b> {shownMail.subject} [PD-…]</div>
          <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", margin: "8px 0 0" }}>{shownMail.body}</pre>
          <div className="muted" style={{ marginTop: 6 }}>The Supertax signature is added below, and info@ is copied in, as on every client email.</div>
        </div> : null}
        {ready.length && !leftToday && !sending ? <div className="panel" style={{ padding: "12px 14px" }}>Today&apos;s {DAILY_CAP} emails have been sent. Come back tomorrow to send the next {Math.min(DAILY_CAP, ready.length)}.</div> : null}
        {ready.length && (leftToday || sending) ? <div className="panel" style={{ padding: "12px 14px", display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <label>Send the next <input type="number" min={1} max={leftToday || 1} value={Math.min(batch, leftToday || batch)} onChange={(e) => setBatch(Math.max(1, Math.min(DAILY_CAP, Number(e.target.value) || 1)))} style={{ width: 64 }} disabled={sending} /> emails</label>
          <label><input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} disabled={sending} /> I&apos;ve checked the preview</label>
          {sending ? <button type="button" onClick={() => { stop.current = true; }}>Pause</button>
            : <button type="button" className="primary" disabled={!checked || !next} onClick={sendBatch}>Send {next} now</button>}
          <span className="muted">Up to {DAILY_CAP} a day ({sentToday} sent today). About {Math.ceil((next * GAP_MS) / 60000)} min. Keep this page open while it sends.</span>
        </div> : null}
        {msg ? <p>{msg}</p> : null}
        <div className="panel tablebox"><table className="jobtable"><thead><tr><th>Client</th><th>Contact</th><th>Email</th><th>State</th></tr></thead><tbody>
          {list.map((r) => { const p = problem(r); return (
            <tr key={r.job_id} onClick={() => setPreview(r.job_id)} style={{ cursor: "pointer", background: preview === r.job_id ? "var(--line)" : undefined }}>
              <td>{r.client?.name ?? r.job_id}</td><td>{r.client?.contact ?? ""}</td><td>{r.sent_to ?? r.client?.email ?? ""}</td>
              <td>{r.sent_at ? <span className="oktxt">Sent {new Date(r.sent_at).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short" })}</span> : p ? <span className="warntxt">{p}</span> : r.error ? <span className="warntxt">Last try failed: {r.error}</span> : "Ready"}</td>
            </tr>); })}
        </tbody></table></div>
      </>}
    </div>
  );
}
