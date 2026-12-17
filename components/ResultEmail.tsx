"use client";
import { useCallback, useEffect, useState } from "react";
import type { createClient } from "@/lib/supabase/client";
import type { Job } from "@/lib/types";
import { fmtDate, svcLabel } from "@/lib/domain";

type SB = ReturnType<typeof createClient>;
const MAX = 25 * 1024 * 1024;
const safe = (name: string) => name.normalize("NFKD").replace(/[^\w.\-]+/g, "_").replace(/_+/g, "_").slice(-120) || "file";

/** Jobs lodged before this step existed don't get it. */
export const RESULT_STEP_FROM = "2026-12-14";
/** Activity lines that mark the step done. */
export const RESULT_SENT = "Result sent to client";
export const RESULT_SKIPPED = "Result email skipped";

/** The standard wording, used until a master admin saves their own. {first_name}, {client} and {job} are filled in. */
export const DEFAULT_RESULT_TEMPLATE = {
  subject: "{client} - {job} lodged - {result_short}",
  body: "Hi {first_name},\n\nWe're pleased to let you know that your {job} has been lodged with the ATO.\n\n{result}\n\nPlease find attached the ATO copy for your records.\n\nIf you have any questions, please don't hesitate to contact us.\n\nKind regards,",
};
const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? v[k] : m));
type Res = { kind: "payable" | "refund" | "nil" | "ack"; amount: string; due: string };
const money = (a: string) => { const n = Number(a.replace(/[$,\s]/g, "")); return a.trim() && Number.isFinite(n) ? `$${n.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : a.trim(); };
const dmy = (d: string) => (d ? fmtDate(d) : "");
/** The lines about the result that go where {result} is in the template. */
/** Acknowledgement only: tells the client it has been lodged. No closing lines, the email signature follows. */
const ackBody = (v: Record<string, string>) => `Hi ${v.first_name || "there"},\n\nWe're pleased to let you know that your ${v.job} has been lodged with the ATO.`;
export function resultLines(r: Res) {
  if (r.kind === "nil") return "There is nothing to pay and no refund for this period.";
  if (r.kind === "refund") return `Refund amount: ${money(r.amount) || "$"}\n\nThe ATO will pay the refund into your nominated bank account.`;
  return `Amount payable: ${money(r.amount) || "$"}\nDue date: ${dmy(r.due)}`;
}
/** Fill the template; a saved template without {result} gets the lines after its second paragraph. */
function compose(body: string, v: Record<string, string>) {
  if (body.includes("{result}")) return fill(body, v);
  const parts = body.split(/\n\s*\n/); parts.splice(Math.min(2, parts.length), 0, "{result}");
  return fill(parts.join("\n\n"), v);
}
/** The short result for the subject line. */
const shortLine = (r: Res) => r.kind === "ack" ? "acknowledgement" : r.kind === "nil" ? "nil, nothing to pay" : r.kind === "refund" ? `refund${r.amount.trim() ? ` of ${money(r.amount)}` : ""}` : `${r.amount.trim() ? `${money(r.amount)} ` : ""}payable${r.due ? ` by ${dmy(r.due)}` : ""}`;
const subj = (t: string, v: Record<string, string>) => fill(t.includes("{result_short}") ? t : `${t} - {result_short}`, v);
export const resultSummary = (r: Res) => r.kind === "ack" ? "Acknowledgement" : r.kind === "nil" ? "Nil" : r.kind === "refund" ? `Refund ${money(r.amount)}` : `${money(r.amount)} payable${r.due ? ` by ${dmy(r.due)}` : ""}`;

/** The last task after Lodge: email the client the standard "lodged" message with the ATO file attached. Supertax clients only. */
export default function ResultEmail({ job, clientName, meId, canDo, supabase, say, head }: {
  job: Job; clientName: string; meId: string; canDo: boolean; supabase: SB; say: (m: string, err?: boolean) => void;
  head: (state: "now" | "done", sub: string) => React.ReactNode;
}) {
  const [done, setDone] = useState<{ body: string; at: string } | null | undefined>(undefined);
  const [form, setForm] = useState<{ ready: boolean | null; to: string; subject: string; body: string }>({ ready: null, to: "", subject: "", body: "" });
  const [tpl, setTpl] = useState(DEFAULT_RESULT_TEMPLATE);
  const [isMaster, setIsMaster] = useState(false);
  // Master admins always; others only when a master admin ticked "Can send the result email". Until the column exists, everyone keeps access.
  const [allowed, setAllowed] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      let r = await supabase.from("profiles").select("role, can_send_result_email").eq("id", meId).maybeSingle();
      if (r.error) r = await supabase.from("profiles").select("role").eq("id", meId).maybeSingle();
      if (!live) return;
      const d = (r.data as { role?: string; can_send_result_email?: boolean } | null) ?? {};
      setIsMaster(d.role === "master");
      setAllowed(d.role === "master" || d.can_send_result_email !== false);
    })();
    return () => { live = false; };
  }, [supabase, meId]);
  const [editTpl, setEditTpl] = useState<typeof DEFAULT_RESULT_TEMPLATE | null>(null);
  const [jobFiles, setJobFiles] = useState<{ id: string; name: string }[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Res>({ kind: "payable", amount: "", due: "" });
  const [vars, setVars] = useState<Record<string, string>>({});
  const [bodyEdited, setBodyEdited] = useState(false);
  const [subjectEdited, setSubjectEdited] = useState(false);
  // Until they are edited by hand, the subject and message follow the Result fields as you type.
  useEffect(() => {
    if (!form.ready) return;
    const v = { ...vars, result: resultLines(res), result_short: shortLine(res) };
    setForm((f) => ({ ...f, ...(bodyEdited ? {} : { body: res.kind === "ack" ? ackBody(v) : compose(tpl.body, v) }), ...(subjectEdited ? {} : { subject: res.kind === "ack" ? fill("{client} - {job} lodged", v) : subj(tpl.subject, v) }) }));
  }, [res, tpl, vars, bodyEdited, subjectEdited, form.ready]);

  const load = useCallback(async () => {
    const [a, f] = await Promise.all([
      supabase.from("job_activity").select("body, created_at").eq("job_id", job.id).eq("kind", "comment")
        .or(`body.like."${RESULT_SENT}*",body.like."${RESULT_SKIPPED}*"`).order("created_at", { ascending: false }).limit(1),
      supabase.from("job_files").select("id, name").eq("job_id", job.id).order("created_at", { ascending: false }),
    ]);
    const row = (a.data as { body: string; created_at: string }[] | null)?.[0];
    setDone(row ? { body: row.body, at: row.created_at } : null);
    setJobFiles((f.data as { id: string; name: string }[] | null) ?? []);
  }, [supabase, job.id]);
  useEffect(() => { load(); }, [load]);

  // Fill the form from the template, the client's email and contact name.
  useEffect(() => {
    if (done !== null || !canDo || !allowed || form.ready !== null) return;
    (async () => {
      const [cfg, c, t] = await Promise.all([
        fetch("/api/email").then((r) => r.json()).catch(() => ({ configured: false })),
        supabase.from("clients").select("email, contact").eq("id", job.client_id).maybeSingle(),
        supabase.from("email_templates").select("subject, body").eq("key", "lodged_result").maybeSingle(),
      ]);
      const cl = (c.data as { email?: string | null; contact?: string | null } | null) ?? {};
      const saved = t.error ? null : (t.data as typeof DEFAULT_RESULT_TEMPLATE | null);
      const use = saved?.subject && saved?.body ? saved : DEFAULT_RESULT_TEMPLATE;
      setTpl(use);
      const v = { first_name: (cl.contact ?? "").trim().split(/\s+/)[0] || "there", client: clientName, job: `${svcLabel(job.service)} for ${job.period}` };
      setVars(v); setBodyEdited(false); setSubjectEdited(false);
      setForm({ ready: !!cfg.configured, to: (cl.email ?? "").trim(), subject: "", body: "" });
    })();
  }, [done, canDo, allowed, form.ready, supabase, job.client_id, job.service, job.period, clientName, meId]);

  async function upload(f: File): Promise<string | false> {
    if (f.size > MAX) { say(`${f.name} is over 25 MB`, true); return false; }
    const path = `${job.id}/${crypto.randomUUID()}-${safe(f.name)}`;
    const up = await supabase.storage.from("job-files").upload(path, f, { contentType: f.type || "application/octet-stream", upsert: false });
    if (up.error) { say(`${f.name} wasn't uploaded: ${up.error.message}`, true); return false; }
    const { data, error } = await supabase.from("job_files").insert({ job_id: job.id, path, name: f.name.slice(0, 255), size: f.size, mime: f.type, kind: "document", uploaded_by: meId }).select("id").single();
    if (error) { await supabase.storage.from("job-files").remove([path]); say(`${f.name} wasn't saved: ${error.message}`, true); return false; }
    return (data as { id: string }).id;
  }

  async function send() {
    if (!form.to.trim() || !form.subject.trim() || !form.body.trim()) { say("Fill in To, Subject and the message first.", true); return; }
    if (res.kind !== "nil" && res.kind !== "ack" && !res.amount.trim()) { say("Type the amount first.", true); return; }
    if (res.kind === "payable" && !res.due) { say("Add the due date first.", true); return; }
    setBusy(true);
    const ids = [...picked];
    for (const f of newFiles) { const id = await upload(f); if (id === false) { setBusy(false); return; } ids.push(id); }
    const r = await fetch(`/api/jobs/${job.id}/email`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ to: form.to, subject: form.subject, body: ids.length ? form.body : form.body.replace(/^Please find attached[^\n]*\n*/m, ""), fileIds: ids, result: true, resultNote: resultSummary(res) }) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { say(d.error ?? "The email wasn't sent. Try again.", true); return; }
    setNewFiles([]); setPicked([]);
    say(`Lodged email sent to ${form.to.trim()}`);
    load();
  }
  async function skip() {
    setBusy(true);
    const { error } = await supabase.from("job_activity").insert({ job_id: job.id, actor_id: meId, kind: "comment", body: `${RESULT_SKIPPED} (no email needed)` });
    setBusy(false);
    if (error) { say(error.message, true); return; }
    load();
  }
  async function saveTpl() {
    if (!editTpl?.subject.trim() || !editTpl.body.trim()) { say("The template needs a subject and a message.", true); return; }
    setBusy(true);
    const { error } = await supabase.from("email_templates").upsert({ key: "lodged_result", subject: editTpl.subject.trim(), body: editTpl.body, updated_by: meId, updated_at: new Date().toISOString() });
    setBusy(false);
    if (error) { say(/email_templates/.test(error.message) ? "Run the database update for email templates first (ask Claude for the SQL)." : error.message, true); return; }
    setTpl(editTpl); setEditTpl(null); setForm({ ready: null, to: "", subject: "", body: "" });
    say("Template saved. It's used for every lodged email from now on");
  }

  if (done === undefined) return null;
  if (done) {
    const skipped = done.body.startsWith(RESULT_SKIPPED);
    return <li className="task done">{head("done", `${skipped ? "Skipped, no email needed" : "Sent"} ${fmtDate(done.at.slice(0, 10))}${done.body.match(/^Result sent to client \(([^)]*)\)/)?.[1] ? ` · ${done.body.match(/^Result sent to client \(([^)]*)\)/)?.[1]}` : ""}`)}</li>;
  }
  if (allowed === null) return null;
  if (!canDo || !allowed) return <li className="task now">{head("now", allowed ? "Email the client that it's lodged, with the ATO file attached" : "Waiting for someone with result email access to email the client")}</li>;
  return <li className="task now">{head("now", "The template is ready: attach the ATO file, then press Send to client")}
    <div className="taskbody resultmail">
      {form.ready === null ? <p className="note">Loading…</p>
        : !form.ready ? <p className="note">Email isn&apos;t set up yet. Ask the master admin to add the email settings in Vercel.</p>
        : editTpl ? <>
          <p className="note" style={{ margin: 0 }}>Standard template for every lodged email. You can use {"{first_name}"}, {"{client}"}, {"{job}"} (e.g. &quot;BAS for Q1 FY27&quot;), {"{result}"} (the amount and due date lines) and {"{result_short}"} (e.g. &quot;$4,218.00 payable by 28 Feb 2027&quot;, for the subject). Your signature is added below on its own.</p>
          <label className="f">Subject<input id="rm-tpl-subject" type="text" value={editTpl.subject} onChange={(e) => setEditTpl({ ...editTpl, subject: e.target.value })} /></label>
          <label className="f">Message<textarea id="rm-tpl-body" rows={10} value={editTpl.body} onChange={(e) => setEditTpl({ ...editTpl, body: e.target.value })} /></label>
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button type="button" onClick={() => setEditTpl(null)}>Cancel</button>
            <button type="button" onClick={() => setEditTpl(DEFAULT_RESULT_TEMPLATE)}>Reset to standard</button>
            <button type="button" className="primary" disabled={busy} onClick={saveTpl}>Save template</button></div>
        </> : <>
          <div className="rmgrid">
            <label className="f">Result<select id="rm-kind" value={res.kind} onChange={(e) => setRes({ ...res, kind: e.target.value as Res["kind"] })}>
              <option value="payable">Payable to the ATO</option><option value="refund">Refund from the ATO</option><option value="nil">Nil (nothing to pay or refund)</option><option value="ack">Acknowledgement only (lodged, no amount)</option></select></label>
            {res.kind !== "nil" && res.kind !== "ack" ? <label className="f">Amount<input id="rm-amount" type="text" inputMode="decimal" placeholder="$0.00" value={res.amount} onChange={(e) => setRes({ ...res, amount: e.target.value })} onBlur={() => setRes({ ...res, amount: money(res.amount) })} /></label> : <span />}
            {res.kind === "payable" ? <label className="f">Due date<input id="rm-due" type="date" value={res.due} onChange={(e) => setRes({ ...res, due: e.target.value })} /></label> : null}
          </div>
          <label className="f">To<input id="rm-to" type="text" value={form.to} placeholder="client@example.com" onChange={(e) => setForm({ ...form, to: e.target.value })} /></label>
          <span className="note">CC info@ and your email signature are added automatically, the same as client queries.</span>
          <label className="f">Subject<input id="rm-subject" type="text" value={form.subject} onChange={(e) => { setSubjectEdited(true); setForm({ ...form, subject: e.target.value }); }} /></label>
          <label className="f">Message<textarea id="rm-body" rows={12} value={form.body} onChange={(e) => { setBodyEdited(true); setForm({ ...form, body: e.target.value }); }} /></label>
          {bodyEdited || subjectEdited ? <span className="note">You edited the {bodyEdited && subjectEdited ? "subject and message" : bodyEdited ? "message" : "subject"}, so it no longer follows the Result fields. <button type="button" className="link" onClick={() => { setBodyEdited(false); setSubjectEdited(false); }}>Rebuild from the template</button></span> : null}
          <div className="f"><span>Attach the ATO file <span className="note">(optional: with no file, the "Please find attached" line is left out)</span></span>
            <div className="rmfiles">
              <label className="chipbtn">📎 Upload file<input id="rm-file" type="file" multiple hidden onChange={(e) => { setNewFiles([...newFiles, ...Array.from(e.target.files ?? [])].slice(0, 10)); e.target.value = ""; }} /></label>
              {newFiles.map((f, i) => <span key={`n${i}`} className="chip on">{f.name} <button type="button" className="link" aria-label={`Remove ${f.name}`} onClick={() => setNewFiles(newFiles.filter((_, k) => k !== i))}>×</button></span>)}
            </div>
            {jobFiles.length ? <details className="rmpick"><summary>Or pick from this job&apos;s files ({jobFiles.length})</summary>
              {jobFiles.map((f) => <label key={f.id} className="row" style={{ gap: 6 }}><input type="checkbox" checked={picked.includes(f.id)}
                onChange={(e) => setPicked(e.target.checked ? [...picked, f.id] : picked.filter((x) => x !== f.id))} /> {f.name}</label>)}</details> : null}
          </div>
          <div className="row" style={{ justifyContent: "flex-end" }}>
            {isMaster ? <button type="button" className="link" style={{ marginRight: "auto" }} onClick={() => setEditTpl({ ...tpl })}>✎ Edit standard template</button> : null}
            <button type="button" disabled={busy} title="No email needed for this job: close the step" onClick={skip}>Skip (no email needed)</button>
            <button type="button" className="primary" disabled={busy || !form.to.trim()} title={!picked.length && !newFiles.length ? "Sends without an attachment" : undefined} onClick={send}>{busy ? "Sending…" : "Send to client"}</button></div>
        </>}
    </div></li>;
}
