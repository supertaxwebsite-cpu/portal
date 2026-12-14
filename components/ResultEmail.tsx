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
  subject: "{client} - {job} lodged",
  body: "Hi {first_name},\n\nWe're pleased to let you know that your {job} has been lodged with the ATO.\n\nPlease find attached the ATO copy, which shows the final amount payable or refundable. If an amount is payable, the due date and payment reference are shown on it as well.\n\nIf you have any questions, please don't hesitate to contact us.\n\nKind regards,",
};
const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? v[k] : m));

/** The last task after Lodge: email the client the standard "lodged" message with the ATO file attached. Supertax clients only. */
export default function ResultEmail({ job, clientName, meId, canDo, supabase, say, head }: {
  job: Job; clientName: string; meId: string; canDo: boolean; supabase: SB; say: (m: string, err?: boolean) => void;
  head: (state: "now" | "done", sub: string) => React.ReactNode;
}) {
  const [done, setDone] = useState<{ body: string; at: string } | null | undefined>(undefined);
  const [form, setForm] = useState<{ ready: boolean | null; to: string; subject: string; body: string }>({ ready: null, to: "", subject: "", body: "" });
  const [tpl, setTpl] = useState(DEFAULT_RESULT_TEMPLATE);
  const [isMaster, setIsMaster] = useState(false);
  const [editTpl, setEditTpl] = useState<typeof DEFAULT_RESULT_TEMPLATE | null>(null);
  const [jobFiles, setJobFiles] = useState<{ id: string; name: string }[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);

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
    if (done !== null || !canDo || form.ready !== null) return;
    (async () => {
      const [cfg, c, t, p] = await Promise.all([
        fetch("/api/email").then((r) => r.json()).catch(() => ({ configured: false })),
        supabase.from("clients").select("email, contact").eq("id", job.client_id).maybeSingle(),
        supabase.from("email_templates").select("subject, body").eq("key", "lodged_result").maybeSingle(),
        supabase.from("profiles").select("role").eq("id", meId).maybeSingle(),
      ]);
      const cl = (c.data as { email?: string | null; contact?: string | null } | null) ?? {};
      const saved = t.error ? null : (t.data as typeof DEFAULT_RESULT_TEMPLATE | null);
      const use = saved?.subject && saved?.body ? saved : DEFAULT_RESULT_TEMPLATE;
      setTpl(use);
      setIsMaster((p.data as { role?: string } | null)?.role === "master");
      const v = { first_name: (cl.contact ?? "").trim().split(/\s+/)[0] || "there", client: clientName, job: `${svcLabel(job.service)} for ${job.period}` };
      setForm({ ready: !!cfg.configured, to: (cl.email ?? "").trim(), subject: fill(use.subject, v), body: fill(use.body, v) });
    })();
  }, [done, canDo, form.ready, supabase, job.client_id, job.service, job.period, clientName, meId]);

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
    if (!picked.length && !newFiles.length) { say("Attach the ATO file first.", true); return; }
    setBusy(true);
    const ids = [...picked];
    for (const f of newFiles) { const id = await upload(f); if (id === false) { setBusy(false); return; } ids.push(id); }
    const r = await fetch(`/api/jobs/${job.id}/email`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ to: form.to, subject: form.subject, body: form.body, fileIds: ids, result: true }) });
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
    return <li className="task done">{head("done", `${skipped ? "Skipped, no email needed" : "Sent"} ${fmtDate(done.at.slice(0, 10))}`)}</li>;
  }
  if (!canDo) return <li className="task now">{head("now", "Email the client that it's lodged, with the ATO file attached")}</li>;
  return <li className="task now">{head("now", "The template is ready: attach the ATO file, then press Send to client")}
    <div className="taskbody resultmail">
      {form.ready === null ? <p className="note">Loading…</p>
        : !form.ready ? <p className="note">Email isn&apos;t set up yet. Ask the master admin to add the email settings in Vercel.</p>
        : editTpl ? <>
          <p className="note" style={{ margin: 0 }}>Standard template for every lodged email. You can use {"{first_name}"}, {"{client}"} and {"{job}"} (e.g. &quot;BAS for Q1 FY27&quot;). Your signature is added below on its own.</p>
          <label className="f">Subject<input id="rm-tpl-subject" type="text" value={editTpl.subject} onChange={(e) => setEditTpl({ ...editTpl, subject: e.target.value })} /></label>
          <label className="f">Message<textarea id="rm-tpl-body" rows={10} value={editTpl.body} onChange={(e) => setEditTpl({ ...editTpl, body: e.target.value })} /></label>
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button type="button" onClick={() => setEditTpl(null)}>Cancel</button>
            <button type="button" onClick={() => setEditTpl(DEFAULT_RESULT_TEMPLATE)}>Reset to standard</button>
            <button type="button" className="primary" disabled={busy} onClick={saveTpl}>Save template</button></div>
        </> : <>
          <label className="f">To<input id="rm-to" type="text" value={form.to} placeholder="client@example.com" onChange={(e) => setForm({ ...form, to: e.target.value })} /></label>
          <span className="note">CC info@ and your signature are added automatically.</span>
          <label className="f">Subject<input id="rm-subject" type="text" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></label>
          <label className="f">Message<textarea id="rm-body" rows={10} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} /></label>
          <div className="f"><span>Attach the ATO file</span>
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
            <button type="button" className="primary" disabled={busy || !form.to.trim() || (!picked.length && !newFiles.length)} title={!picked.length && !newFiles.length ? "Attach the ATO file first" : undefined} onClick={send}>{busy ? "Sending…" : "Send to client"}</button></div>
        </>}
    </div></li>;
}
