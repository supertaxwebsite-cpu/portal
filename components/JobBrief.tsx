"use client";
type MailKind = "request" | "followup" | "own";
import { BAS_KEYS, BAS_LABEL, BAS_TEMPLATES, basVars, fillVars, type BasKey } from "@/lib/basEmail";
import { splitMail } from "@/lib/mailText";
import type { MouseEvent as RMouseEvent, ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { createClient } from "@/lib/supabase/client";
import type { Job, Person } from "@/lib/types";
import { svcLabel, ST, statusOf, fmtDate, daysFrom, clientQueryAllowed } from "@/lib/domain";
import { KEY, STEPS, taskLists } from "@/lib/checklists";
import { useAskClient } from "@/lib/askClient";
import ReviewNotes from "./ReviewNotes";
import type { JobFile } from "./JobFiles";

type SB = ReturnType<typeof createClient>;
interface Query { id: string; job_id: string; parent_id: string | null; author_id: string | null; to_id: string | null; body: string; file_id: string | null; answered_at: string | null; created_at: string }
interface Check { item: string; done_by: string | null; done_at: string }
interface Act { id: string; kind: string; body: string; from_value: string | null; to_value: string | null; actor_id: string | null; created_at: string }
const IR_KEY = KEY.ir;
const IR_DONE = "STEP: Initial review complete";
const IRV = "Internal review: ";
/** The Review, Client signature and Lodge checklists, drawn by the job page inside those task rows. */
export type StageLists = Record<"review" | "audit" | "sign" | "lodge", { el: ReactNode; done: boolean; marked: number; total: number }>;
/** A step in preparation, in the order it happened. */
export interface PrepRow { kind: "ir" | "proc"; n: number; afterQuery: boolean; afterChanges?: boolean; afterReview?: boolean; current: boolean; done: boolean; hours: number; marked: number; total: number; complete?: () => void }
const when = (s: string) => (s && !isNaN(Date.parse(s)) ? new Date(s) : new Date()).toLocaleString("en-AU", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const MAX = 25 * 1024 * 1024;
const safe = (name: string) => name.normalize("NFKD").replace(/[^\w.\-]+/g, "_").replace(/_+/g, "_").slice(-120) || "file";

/** The job at a glance (for team members, instead of the edit form), its checklist,
 *  and internal queries: question on the left, the manager's reply beside it. */
const fmtHm = (h: number) => { const m = Math.round(h * 60); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`; };

export default function JobBrief({ job, clientName, clientPractice, showInfo, meId, canAnswerAll, team, defaultTo, readOnly, supabase, personName, say, onQueries, onNewClient, onRaised, onAnswered, onPassed, timer, queryHours, onProgress, tasks }: {
  /** Task list mode: the job page draws each preparation row's header and the rows after preparation. */
  tasks?: { head: (r: PrepRow) => ReactNode; after: (lists: StageLists) => ReactNode; active: boolean; prepTime: (from: string | null, to: string | null) => number; onClientReplied?: () => void };
  job: Job; clientName: string; clientPractice?: string | null; showInfo: boolean; meId: string; canAnswerAll: boolean; team: Person[]; defaultTo: string | null; readOnly?: boolean;
  supabase: SB; personName: (id: string | null) => string; say: (m: string, err?: boolean) => void; onQueries?: (open: number) => void; onNewClient?: () => void;
  /** A query was raised on this job: stop the timer and move the job to Internal query or Query with client. */
  onRaised?: (j: Job, kind: "internal" | "client") => void;
  /** A response was sent; stillOpen is how many internal queries on the job are still unanswered. */
  onAnswered?: (j: Job, stillOpen: number) => void;
  /** An internal query to me was passed on to someone else. */
  onPassed?: () => void;
  /** Job timer, so the person a query was raised to can time their answer onto their own timesheet. */
  /** Checklist progress: items marked Checked or N/A, out of the total. */
  onProgress?: (marked: number, total: number) => void;
  queryHours?: (q: { to_id: string | null; created_at: string; answered_at: string | null }) => number;
  timer?: { runningHere: boolean; busy: boolean; start: (j: Job) => void; stop: () => void };
}) {
  const [qs, setQs] = useState<Query[] | null>(null);
  const [checks, setChecks] = useState<Check[]>([]);
  const [acts, setActs] = useState<Act[]>([]);
  const [files, setFiles] = useState<Record<string, JobFile>>({});
  const [missing, setMissing] = useState(false);
  const [ask, setAsk] = useState({ to: defaultTo ?? "", body: "" });
  const [askFile, setAskFile] = useState<File | null>(null);
  const [mailFiles, setMailFiles] = useState<File[]>([]); // client query email: up to 15 files
  const [reply, setReply] = useState<Record<string, string>>({});
  const [replyFile, setReplyFile] = useState<Record<string, File | null>>({});
  const [busy, setBusy] = useState(false);
  const [askKind, setAskKind] = useState<"internal" | "client">("internal");
  const askClient = useAskClient(supabase, meId);
  // Client queries are only for Supertax clients.
  const cqPractice = clientQueryAllowed({ practice: clientPractice });
  const [cqManual, setCqManual] = useState(false); // client query asked outside the portal (phone, WhatsApp, own email)
  const [passTo, setPassTo] = useState<Record<string, string>>({});
  // Master admins and team leaders can close an open query without waiting for the reply.
  const [closing, setClosing] = useState<Record<string, string | undefined>>({});
  async function closeQuery(q: Query) {
    setBusy(true);
    const { error } = await supabase.rpc("close_job_query", { p_query: q.id, p_note: (closing[q.id] ?? "").trim() });
    setBusy(false);
    if (error) { say(/close_job_query/.test(error.message) ? "Run database-update-close-query.sql in Supabase first." : `Not closed: ${error.message}`, true); return; }
    const stillOpen = questions.filter((x) => x.id !== q.id && !x.answered_at && !replies.some((r) => r.parent_id === x.id)).length;
    onAnswered?.(job, stillOpen);
    say(`Query closed. ${[personName(q.author_id), personName(q.to_id)].filter(Boolean).join(" and ")} ${q.to_id && q.author_id ? "are" : "is"} told`);
    setClosing({ ...closing, [q.id]: undefined }); await load();
  }
  // Client query by email: who it goes to, subject and message (CC info@ and the signature are added by the server).
  const [mail, setMail] = useState<{ ready: boolean | null; to: string; subject: string; body: string; touched: boolean }>({ ready: null, to: "", subject: "", body: "", touched: false });
  const [inbound, setInbound] = useState<{ id: string; from_addr: string | null; subject: string; body: string; files: string[]; created_at: string }[]>([]);
  // The last email we sent the client from this job: a follow-up goes in the same thread even if they never replied.
  const [lastOut, setLastOut] = useState<{ to_addr: string[] | null; subject: string; created_at: string } | null>(null);
  // Task rows fold up when you click their header. Finished ones start folded.
  const tasksRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    tasksRef.current?.querySelectorAll<HTMLLIElement>(":scope > li.task").forEach((li) => {
      if (li.dataset.init || li.children.length < 2) return;
      li.dataset.init = "1";
      if (li.matches(".done, .answered, .rn.closed, .rn.cleared") || li.querySelector(":scope > .taskhead.done")) li.dataset.min = "1";
    });
  });
  const foldTask = (e: RMouseEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest("button, select, input, textarea, a, label")) return;
    const head = t.closest(".taskhead"); const li = head?.parentElement;
    if (!head || !li || !li.matches("li.task") || li.children.length < 2) return;
    if (li.dataset.min) delete li.dataset.min; else li.dataset.min = "1";
  };
  const [askOpen, setAskOpen] = useState(false);
  // Optional internal review: the preparer asks a colleague to check the work before it goes to the reviewer.
  // Saved as an internal query whose text starts with IRV, so the colleague answers it the same way.
  const [irv, setIrv] = useState<{ open: boolean; to: string; body: string }>({ open: false, to: "", body: "" });

  const load = useCallback(async () => {
    const [q, c, f, a] = await Promise.all([
      supabase.from("job_queries").select("*").eq("job_id", job.id).order("created_at"),
      supabase.from("job_checks").select("item, done_by, done_at").eq("job_id", job.id),
      supabase.from("job_files").select("*").eq("job_id", job.id),
      supabase.from("job_activity").select("id,kind,body,from_value,to_value,actor_id,created_at").eq("job_id", job.id).in("kind", ["comment", "status"]).order("created_at"),
    ]);
    setActs((a.data as Act[] | null) ?? []);
    supabase.from("job_emails").select("id, from_addr, to_addr, subject, body, files, created_at, direction, message_id").eq("job_id", job.id).order("created_at")
      .then(({ data, error }) => {
        if (error) return;
        const all = (data ?? []) as (typeof inbound[number] & { direction: string; to_addr: string[] | null; message_id: string | null })[];
        setInbound(all.filter((m) => m.direction === "in"));
        setLastOut([...all].reverse().find((m) => m.direction !== "in" && m.message_id && !/^result/i.test(m.subject)) ?? null);
      });
    if (q.error) { setMissing(true); setQs([]); return; }
    const list = q.data as Query[];
    setQs(list); setChecks((c.data as Check[] | null) ?? []);
    setFiles(Object.fromEntries(((f.data as JobFile[] | null) ?? []).map((x) => [x.id, x])));
    onQueries?.(list.filter((x) => !x.parent_id && !x.answered_at && !list.some((r) => r.parent_id === x.id)).length);
  }, [supabase, job.id, onQueries]);
  useEffect(() => {
    load();
    const ch = supabase.channel(`job-brief-${job.id}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "job_queries", filter: `job_id=eq.${job.id}` }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: "job_checks", filter: `job_id=eq.${job.id}` }, () => load())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "job_activity", filter: `job_id=eq.${job.id}` }, () => load())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "job_emails", filter: `job_id=eq.${job.id}` }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [supabase, job.id, load]);
  useEffect(() => { load(); }, [job.status, load]);

  async function upload(f: File): Promise<string | null | false> {
    if (f.size > MAX) { say(`${f.name} is over 25 MB`, true); return false; }
    const path = `${job.id}/${crypto.randomUUID()}-${safe(f.name)}`;
    const up = await supabase.storage.from("job-files").upload(path, f, { contentType: f.type || "application/octet-stream", upsert: false });
    if (up.error) { say(`${f.name} wasn't uploaded: ${up.error.message}`, true); return false; }
    const { data, error } = await supabase.from("job_files").insert({ job_id: job.id, path, name: f.name.slice(0, 255), size: f.size, mime: f.type, kind: "query_sheet", uploaded_by: meId }).select("id").single();
    if (error) { await supabase.storage.from("job-files").remove([path]); say(`${f.name} wasn't saved: ${error.message}`, true); return false; }
    return (data as { id: string }).id;
  }
  async function post(row: { body: string; to_id?: string | null; parent_id?: string }, file: File | null) {
    if (!row.body.trim()) { say("Type your message first.", true); return false; }
    setBusy(true);
    const fileId = file ? await upload(file) : null;
    if (fileId === false) { setBusy(false); return false; }
    const { error } = await supabase.from("job_queries").insert({ job_id: job.id, author_id: meId, ...row, body: row.body.trim(), file_id: fileId });
    setBusy(false);
    if (error) { say(`Not sent: ${error.message}`, true); return false; }
    if (row.parent_id) {
      const stillOpen = questions.filter((q) => q.id !== row.parent_id && !q.answered_at && !replies.some((r) => r.parent_id === q.id)).length;
      onAnswered?.(job, stillOpen);
    } else onRaised?.(job, "internal");
    await load(); return true;
  }
  useEffect(() => {
    if (askKind !== "client" || !askOpen || mail.ready !== null) return;
    (async () => {
      const isBas = job.service === "bas" && !!basVars(job.period, job.due_date);
      const [cfg, c, t, me] = await Promise.all([
        fetch("/api/email").then((r) => r.json()).catch(() => ({ configured: false })),
        supabase.from("clients").select("email, contact").eq("id", job.client_id).maybeSingle(),
        isBas ? supabase.from("email_templates").select("key, subject, body").in("key", BAS_KEYS) : Promise.resolve({ data: [], error: null }),
        supabase.from("profiles").select("role").eq("id", meId).maybeSingle(),
      ]);
      setIsMasterMe((me.data as { role?: string } | null)?.role === "master");
      // BAS jobs: the standard BAS documents request (or the follow-up), as saved by a master admin or the standard wording.
      const saved = new Map(((t.data ?? []) as { key: BasKey; subject: string; body: string }[]).map((x) => [x.key, x]));
      const basTpl = (k: BasKey) => ({ subject: saved.get(k)?.subject || BAS_TEMPLATES[k].subject, body: saved.get(k)?.body || BAS_TEMPLATES[k].body });
      const cl = (c.data as { email?: string | null; contact?: string | null } | null) ?? {};
      const first = (cl.contact ?? "").trim().split(/\s+/)[0] ?? "";
      const bv = isBas ? { ...basVars(job.period, job.due_date)!, first_name: first || "there", client: clientName } : null;
      // We've emailed the client before (they may or may not have replied): follow up in the same email thread.
      const lastIn = inbound[inbound.length - 1];
      const noReply = !!lastOut && (!lastIn || lastOut.created_at > lastIn.created_at);
      const subj = noReply ? lastOut!.subject : lastIn?.subject;
      const threadSubj = subj ? (/^re:/i.test(subj) ? subj : `Re: ${subj}`) : "";
      const hi = `Hi ${first || "there"},\n\n`;
      // Own question: a plain message (the client may already have sent everything and we just have a question).
      const own = { subject: threadSubj || `${clientName} - ${svcLabel(job.service)} ${job.period} - query`,
        body: lastIn ? `${hi}Thank you for the information. We have a few questions:\n\n1. \n\n` : `${hi}We have a few questions about your ${svcLabel(job.service)} for ${job.period}:\n\n1. \n\n` };
      const opts: Partial<Record<MailKind, { subject: string; body: string }>> = bv ? {
        request: { subject: threadSubj || fillVars(basTpl("bas_request").subject, bv), body: fillVars(basTpl("bas_request").body, bv) },
        ...(lastOut || lastIn ? { followup: { subject: threadSubj, body: fillVars(basTpl("bas_followup").body, bv) } } : {}),
        own,
      } : {
        own: noReply ? { subject: threadSubj, body: `${hi}Just following up on my email below. We're still waiting on the following to complete your ${svcLabel(job.service)} for ${job.period}:\n\n1. \n\n` }
          : lastIn ? own : { subject: threadSubj || `${clientName} - ${svcLabel(job.service)} ${job.period} - information required`, body: `${hi}To complete your ${svcLabel(job.service)} for ${job.period}, could you please send us the following:\n\n1. \n\n` },
      };
      // BAS jobs start on the request (first email), the follow-up (no reply yet) or own question (the client has replied).
      const start: MailKind = bv ? (!lastIn && !lastOut ? "request" : noReply ? "followup" : "own") : "own";
      setMailOpts(opts); setMailKind(start);
      setMail({ ready: !!cfg.configured, to: (noReply ? (lastOut!.to_addr ?? []).join(", ") : lastIn?.from_addr ?? cl.email ?? "").trim() || (cl.email ?? ""), touched: false,
        subject: opts[start]!.subject, body: opts[start]!.body });
    })();
  }, [askKind, askOpen, mail.ready, supabase, job.client_id, job.service, job.period, job.due_date, clientName, inbound, lastOut, meId]);
  // BAS jobs: which ready-made message is in the form (switching replaces the subject and message).
  const [mailOpts, setMailOpts] = useState<Partial<Record<MailKind, { subject: string; body: string }>>>({});
  const [mailKind, setMailKind] = useState<MailKind>("own");
  // Master admins can change the BAS email wording for everyone.
  const [isMasterMe, setIsMasterMe] = useState(false);
  const [basEdit, setBasEdit] = useState<{ key: BasKey; subject: string; body: string } | null>(null);
  async function openBasEdit(key: BasKey) {
    const { data } = await supabase.from("email_templates").select("subject, body").eq("key", key).maybeSingle();
    const d = data as { subject: string; body: string } | null;
    setBasEdit({ key, subject: d?.subject || BAS_TEMPLATES[key].subject, body: d?.body || BAS_TEMPLATES[key].body });
  }
  async function saveBasEdit() {
    if (!basEdit || !basEdit.body.trim()) return;
    setBusy(true);
    const { error } = await supabase.from("email_templates").upsert({ key: basEdit.key, subject: basEdit.subject.trim(), body: basEdit.body, updated_by: meId, updated_at: new Date().toISOString() });
    setBusy(false);
    if (error) { say(error.message, true); return; }
    setBasEdit(null); setMail({ ready: null, to: "", subject: "", body: "", touched: false });
    say("Saved. Every BAS email uses this wording from now on");
  }
  async function sendClientEmail() {
    if (!mail.to.trim() || !mail.subject.trim() || !mail.body.trim()) { say("Fill in To, Subject and the message first.", true); return false; }
    setBusy(true);
    if (mailFiles.reduce((t, f) => t + f.size, 0) > 30 * 1024 * 1024) { say("The files add up to more than 30 MB. Send fewer files, or share a Dropbox link.", true); setBusy(false); return false; }
    const fileIds: string[] = [];
    for (const f of mailFiles) { const id = await upload(f); if (id === false) { setBusy(false); return false; } if (id) fileIds.push(id); }
    const r = await fetch(`/api/jobs/${job.id}/email`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ to: mail.to, subject: mail.subject, body: mail.body, fileIds, clientQuery: true, markQuery: false, thread: inbound.length > 0 || !!lastOut }) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { say(d.error ?? "The email wasn't sent. Try again.", true); return false; }
    await closeMyQueries(`emailed ${mail.to.trim()}: ${mail.subject.trim()}`);
    await load();
    onRaised?.(job, "client");
    return true;
  }
  // Asking the client answers any internal query sent to me on this job: it leaves my list and waits only as a client query.
  async function closeMyQueries(text: string) {
    const open = questions.filter((q) => q.to_id === meId && !q.answered_at && !replies.some((x) => x.parent_id === q.id));
    for (const q of open) await supabase.from("job_queries").insert({ job_id: job.id, author_id: meId, parent_id: q.id, body: `Asked the client instead: ${text.trim()}`.slice(0, 4000) });
  }
  async function postClientQuery(body: string) {
    if (!body.trim()) { say("Type the query first.", true); return false; }
    setBusy(true);
    const { error } = await supabase.from("job_activity").insert({ job_id: job.id, actor_id: meId, kind: "comment", body: `Client query: ${body.trim()}` });
    if (!error) await closeMyQueries(body);
    setBusy(false);
    if (error) { say(`Not saved: ${error.message}`, true); return false; }
    await load();
    onRaised?.(job, "client");
    return true;
  }
  async function mark(item: string, to: "done" | "na" | null) {
    const del = await supabase.from("job_checks").delete().eq("job_id", job.id).in("item", [item, `N/A: ${item}`]);
    if (del.error) { say(`Not saved: ${del.error.message}`, true); return; }
    if (to) {
      const { error } = await supabase.from("job_checks").insert({ job_id: job.id, item: to === "na" ? `N/A: ${item}` : item, done_by: meId, done_at: new Date().toISOString() });
      if (error) { say(`Not saved: ${error.message}`, true); return; }
    }
    load();
  }
  async function openFile(id: string | null) {
    const f = id ? files[id] : undefined;
    if (!f) { say("That file has been deleted.", true); return; }
    const { data } = await supabase.storage.from("job-files").createSignedUrl(f.path, 120);
    if (data) window.open(data.signedUrl, "_blank", "noopener");
  }
  const fileChip = (id: string | null) => id ? <button type="button" className="link qfile" onClick={() => openFile(id)}>📎 {files[id]?.name ?? "Attachment"}</button> : null;
  const pickFile = (onPick: (f: File | null) => void, f: File | null, id: string) => <>
    <input id={id} type="file" hidden onChange={(e) => onPick(e.target.files?.[0] ?? null)} />
    <button type="button" onClick={() => (document.getElementById(id) as HTMLInputElement | null)?.click()}>{f ? `📎 ${f.name}` : "Attach query sheet"}</button>
    {f ? <button type="button" className="link" onClick={() => onPick(null)}>Remove</button> : null}</>;

  // Client query email: pick several files at once (or add more), up to MAX_MAIL_FILES.
  const MAX_MAIL_FILES = 15;
  const pickFiles = () => <>
    <input id="q-mail-file" type="file" multiple hidden onChange={(e) => {
      const add = Array.from(e.target.files ?? []); e.target.value = "";
      const next = [...mailFiles, ...add];
      if (next.length > MAX_MAIL_FILES) say(`Up to ${MAX_MAIL_FILES} files per email. The first ${MAX_MAIL_FILES} are attached.`, true);
      setMailFiles(next.slice(0, MAX_MAIL_FILES));
    }} />
    <button type="button" disabled={mailFiles.length >= MAX_MAIL_FILES} onClick={() => (document.getElementById("q-mail-file") as HTMLInputElement | null)?.click()}>{mailFiles.length ? `📎 Add more (${mailFiles.length}/${MAX_MAIL_FILES})` : "Attach files"}</button></>;
  const mailFileList = mailFiles.length ? <div className="mfiles">{mailFiles.map((f, i) => <span key={i} className="mfile">📄 {f.name}<button type="button" className="link" aria-label={`Remove ${f.name}`} onClick={() => setMailFiles(mailFiles.filter((_, k) => k !== i))}>✕</button></span>)}</div> : null;

  const lists = taskLists(job.service, checks.map((c) => c.item), { noSign: job.needs_signature === false });
  const items = lists.proc;
  const IR_ITEMS = lists.ir;
  const done = new Map(checks.map((c) => [c.item, c]));
  // Each checklist item is marked Checked or N/A (N/A is saved as "N/A: <item>").
  const NA = (i: string) => `N/A: ${i}`;
  const markOf = (i: string) => { const c = done.get(i); if (c) return { c, na: false }; const n = done.get(NA(i)); return n ? { c: n, na: true } : null; };
  const isMarked = (i: string) => !!markOf(i);
  const markedN = items.filter(isMarked).length;
  useEffect(() => { onProgress?.(markedN, items.length); }, [markedN, items.length, onProgress]);
  const itemEl = (i: string, label = i) => { const m = markOf(i); return (
    <li key={i} className={m ? (m.na ? "na" : "done") : undefined}><span className="ci">{label}</span>
      <span className="row cmark">{m ? <span className="note">{m.na ? "N/A · " : ""}{personName(m.c.done_by) || "someone"} · {when(m.c.done_at)}</span> : null}
        <button type="button" className={m && !m.na ? "on ok2" : undefined} disabled={readOnly || missing} aria-pressed={!!m && !m.na} onClick={() => mark(i, m && !m.na ? null : "done")}>✓ Checked</button>
        <button type="button" className={m?.na ? "on na2" : undefined} disabled={readOnly || missing} aria-pressed={!!m?.na} onClick={() => mark(i, m?.na ? null : "na")}>N/A</button></span></li>); };
  const questions = (qs ?? []).filter((q) => !q.parent_id);
  const replies = (qs ?? []).filter((q) => q.parent_id);
  const d = job.due_date ? daysFrom(job.due_date) : null;

  const checklistEl = (<>
        {STEPS[job.service] ? (() => {
        const steps = STEPS[job.service];
        const nowIdx = steps.findIndex((s) => s.items.some((i) => !isMarked(i)));
        const allDone = markedN;
        return <section className="briefsec">
          <h3>Steps <span className="note">{allDone} of {items.length} done</span></h3>
          <div className="stepbar"><i style={{ width: `${(allDone / Math.max(1, items.length)) * 100}%` }} /></div>
          <ol className="steps">{steps.map((s, n) => { const d = s.items.filter(isMarked).length; const state = d === s.items.length ? "done" : n === nowIdx ? "now" : "";
            return (
              <li key={s.title} className={state}>
                <div className="stephead"><span className="dot">{state === "done" ? "✓" : n + 1}</span><strong>{s.title}</strong><span className="note">{d} of {s.items.length}</span></div>
                {state !== "done" || n === steps.length - 1 ? <ul className="checklist">{s.items.map((i) => itemEl(i))}</ul> : null}
                {n === steps.length - 1 && job.service === "company_formation" && onNewClient && !readOnly ? <button type="button" className="primary" style={{ marginTop: 8 }} onClick={onNewClient}>Create the new company as a client</button> : null}
              </li>); })}</ol>
        </section>;
      })() : items.length ? <section className="briefsec">
        <h3>Checklist <span className="note">{markedN} of {items.length} done</span></h3>
        <ul className="checklist">{items.map((i) => itemEl(i))}</ul>
      </section> : null}

  </>);
  const askForm = (<div className="qnew">
            <div className="qkind" role="radiogroup" aria-label="Type of query">
              <button type="button" role="radio" aria-checked={askKind === "internal"} className={askKind === "internal" ? "on" : undefined} onClick={() => setAskKind("internal")}>Internal query<span>to a team member</span></button>
              <button type="button" role="radio" aria-checked={askKind === "client"} className={`${askKind === "client" ? "on" : ""}${askClient.ok && cqPractice ? "" : " locked"}`.trim() || undefined} onClick={() => setAskKind("client")}>{askClient.ok && cqPractice ? "" : "🔒 "}Client query<span>to the client</span></button>
            </div>
            {askKind === "client" && !cqPractice ? <div className="cqlock"><b>Client queries are only for Supertax clients.</b> This client is with {clientPractice || "another practice"}, so no client query is sent from the portal. Raise an internal query instead.
              <div className="row" style={{ marginTop: 8 }}><button type="button" onClick={() => setAskKind("internal")}>Send an internal query instead</button></div></div>
            : askKind === "client" && !askClient.ok ? <div className="cqlock"><b>You can&apos;t send client queries.</b> Send an internal query to {askClient.leader ? <b>{personName(askClient.leader)}</b> : "your team leader"}{askClient.leader ? " (your team leader)" : ""} with what to ask, and they&apos;ll ask the client.
              <div className="row" style={{ marginTop: 8 }}><button type="button" onClick={() => { setAskKind("internal"); if (askClient.leader) setAsk((a) => ({ ...a, to: askClient.leader! })); }}>{askClient.leader ? `Ask ${personName(askClient.leader)} instead` : "Send an internal query instead"}</button></div></div>
            : askKind === "internal" ? <>
            <div className="row" style={{ gap: 8 }}><label className="f" style={{ minWidth: 220 }}>Ask<select id="q-ask-to" value={ask.to} onChange={(e) => setAsk({ ...ask, to: e.target.value })}>
              <option value="">Choose who answers…</option>{team.filter((p) => p.id !== meId).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></label></div>
            <textarea id="q-ask-body" placeholder="What's the query? e.g. Client has fuel receipts without tax invoices, can we claim the GST?" value={ask.body} onChange={(e) => setAsk({ ...ask, body: e.target.value })} />
            <div className="row">{pickFile(setAskFile, askFile, "q-ask-file")}<span style={{ flex: 1 }} />
              <button type="button" className="primary" disabled={busy || !ask.body.trim() || !ask.to} onClick={async () => { if (await post({ body: ask.body, to_id: ask.to }, askFile)) { setAsk({ ...ask, body: "" }); setAskFile(null); setAskOpen(false); say(`Query sent to ${personName(ask.to)}. Your timer stopped and the job is now Internal query`); } }}>Send internal query</button></div>
            <span className="note">{ask.to ? `Only ${personName(ask.to)} can respond. ` : "Only the person you pick can respond. "}Your timer stops and the job moves to Internal query until they answer.</span>
            </> : <>
            {mail.ready && !cqManual && job.service === "bas" && basVars(job.period, job.due_date) ? <div className="note" style={{ marginBottom: 6 }}>
              <div className="qkind" role="radiogroup" aria-label="Which message" style={{ marginBottom: 6 }}>
                {(Object.keys(mailOpts) as MailKind[]).map((k) => <button key={k} type="button" role="radio" aria-checked={mailKind === k} className={mailKind === k ? "on" : undefined}
                  onClick={() => { const o = mailOpts[k]!; setMailKind(k); setMail({ ...mail, subject: o.subject || mail.subject, body: o.body }); }}>
                  {k === "request" ? "BAS documents request" : k === "followup" ? "BAS follow-up" : "My own question"}<span>{k === "request" ? "ask for the quarter's documents" : k === "followup" ? "documents not received yet" : "write your own message"}</span></button>)}
              </div>
              Switching replaces the message below. Change anything before you send.
              {isMasterMe ? <> <button type="button" className="link" onClick={() => openBasEdit("bas_request")}>✎ Edit BAS request wording</button> · <button type="button" className="link" onClick={() => openBasEdit("bas_followup")}>✎ Edit follow-up wording</button></> : null}</div> : null}
            {basEdit ? <div className="cqlock" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <b>{BAS_LABEL[basEdit.key]}: standard wording for every BAS job</b>
              <span className="note">You can use {"{first_name}"}, {"{client}"}, {"{quarter_label}"} (Q2 FY2027), {"{quarter_long}"} (Quarter 2 FY2027), {"{period_months}"} (October to December 2026), {"{period_words}"} (1 October to 31 December 2026), {"{period_start}"}, {"{period_end}"}, {"{due_date}"} and {"{send_by}"} (a week before the due date). The follow-up keeps the subject of the first email. The signature is added below on its own.</span>
              {basEdit.key === "bas_request" ? <label className="f">Subject<input type="text" value={basEdit.subject} onChange={(e) => setBasEdit({ ...basEdit, subject: e.target.value })} /></label> : null}
              <textarea rows={14} value={basEdit.body} onChange={(e) => setBasEdit({ ...basEdit, body: e.target.value })} />
              <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}><button type="button" onClick={() => setBasEdit(null)}>Cancel</button>
                <button type="button" onClick={() => setBasEdit({ ...basEdit, subject: BAS_TEMPLATES[basEdit.key].subject, body: BAS_TEMPLATES[basEdit.key].body })}>Reset to standard</button>
                <button type="button" className="primary" disabled={busy} onClick={saveBasEdit}>Save wording</button></div></div> : null}
            {mail.ready && !cqManual ? <>
            <label className="f">To<input id="q-mail-to" type="text" value={mail.to} placeholder="client@example.com" onChange={(e) => setMail({ ...mail, to: e.target.value })} /></label>
            <label className="f">Subject<input id="q-mail-subject" type="text" value={mail.subject} onChange={(e) => setMail({ ...mail, subject: e.target.value })} /></label>
            <textarea id="q-mail-body" rows={9} value={mail.body} onChange={(e) => setMail({ ...mail, body: e.target.value })} />
            {mailFileList}
            <div className="row">{pickFiles()}<span style={{ flex: 1 }} />
              <button type="button" className="primary" disabled={busy || !mail.to.trim() || !mail.subject.trim() || !mail.body.trim()} onClick={async () => { if (await sendClientEmail()) { setMailFiles([]); setAskOpen(false); setMail({ ready: null, to: "", subject: "", body: "", touched: false }); say(`Email sent to ${mail.to}. The job is now Query with client`); } }}>{busy ? "Sending…" : "Send email to client"}</button></div>
            <span className="note">{inbound.length || lastOut ? <><b>Goes as a follow-up in the same email thread</b>, with the last email quoted below. </> : null}Sent from team@supertax.com.au with info@supertax.com.au copied in and the Supertax signature added at the bottom. When the client replies, it shows here on the job and you get a bell notification. Your timer stops and the job moves to Query with client, with a reminder if there&apos;s no reply in 2 days.</span>
            <div className="row cqout"><span className="note">Already asked the client outside the portal (phone, WhatsApp or your own email)?</span><button type="button" className="primary" disabled={busy} onClick={async () => { if (await postClientQuery("Asked the client outside the portal (phone, WhatsApp or own email)")) { setAskOpen(false); setMail({ ready: null, to: "", subject: "", body: "", touched: false }); say("Marked as sent to the client. The job is now Query with client and off your My jobs until they reply"); } }}>Mark query sent to client</button></div>
            </> : mail.ready === false || cqManual ? <>
            <textarea id="q-ask-client" placeholder="What did you ask the client? e.g. Please send the bank statements for September and October." value={ask.body} onChange={(e) => setAsk({ ...ask, body: e.target.value })} />
            <div className="row"><span style={{ flex: 1 }} />
              <button type="button" className="primary" disabled={busy || !ask.body.trim()} onClick={async () => { if (await postClientQuery(ask.body)) { setAsk({ ...ask, body: "" }); setAskOpen(false); say("Client query noted. Your timer stopped and the job is now Query with client"); } }}>Mark query sent to client</button></div>
            <span className="note">{cqManual ? <>No email is sent from here. </> : <>Email sending isn&apos;t set up, so send the query by email as usual. </>}This notes it on the job history, stops your timer and moves the job to Query with client, off your My jobs until the client replies.{cqManual ? <> <button type="button" className="link" onClick={() => setCqManual(false)}>Write an email instead</button></> : null}</span>
            </> : <span className="note">Loading…</span>}
            </>}
          </div>);
  const ansCol = (q: Query, rs: Query[], mine: boolean) => (<div className="qcol ans">{rs.length ? rs.map((r) => (
                  <div key={r.id}><div className="qhead"><span className="pill ok">{q.body.startsWith(IRV) ? "Review comments" : "Response"}</span> {personName(r.author_id) || "Someone"} · {when(r.created_at)}</div>
                    <div className="qbody">{r.body}</div>{fileChip(r.file_id)}</div>))
                  : mine && !readOnly ? <div className="qreply">
                    {timer && q.to_id === meId ? <div className="row qtimer">{timer.runningHere
                      ? <><span className="runtxt">● Timing your answer</span><span style={{ flex: 1 }} /><button type="button" disabled={timer.busy} onClick={timer.stop}>Stop</button></>
                      : <><span className="note">Start the timer so the time you spend on this goes on your timesheet.</span><span style={{ flex: 1 }} /><button type="button" className="primary" disabled={timer.busy} onClick={() => timer.start(job)}>Start</button></>}</div> : null}
                    <textarea aria-label="Your response" placeholder={q.body.startsWith(IRV) ? "Your review comments: what to fix, or All good" : "Type the response…"} value={reply[q.id] ?? ""} onChange={(e) => setReply({ ...reply, [q.id]: e.target.value })} />
                    <div className="row">{pickFile((f) => setReplyFile({ ...replyFile, [q.id]: f }), replyFile[q.id] ?? null, `qr-file-${q.id}`)}<span style={{ flex: 1 }} />
                      <button type="button" className="primary" disabled={busy || !(reply[q.id] ?? "").trim()} onClick={async () => { if (await post({ body: reply[q.id] ?? "", parent_id: q.id }, replyFile[q.id] ?? null)) { setReply({ ...reply, [q.id]: "" }); setReplyFile({ ...replyFile, [q.id]: null }); say("Response sent"); } }}>{q.body.startsWith(IRV) ? "Send review comments" : "Send response"}</button></div>
                    {q.to_id === meId ? <div className="row qpass"><span className="note">Not yours to answer?</span>
                      <select aria-label="Pass to" value={passTo[q.id] ?? ""} onChange={(e) => setPassTo({ ...passTo, [q.id]: e.target.value })}><option value="">Pass to…</option>
                        {team.filter((p) => p.id !== meId && p.id !== q.author_id).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select>
                      <button type="button" disabled={busy || !passTo[q.id]} onClick={async () => { const to = passTo[q.id]; setBusy(true); const { error } = await supabase.rpc("forward_internal_query", { p_query: q.id, p_to: to }); setBusy(false);
                        if (error) { say(/forward_internal_query/.test(error.message) ? "Run database-update-pass-query.sql in Supabase first." : `Not passed on: ${error.message}`, true); return; }
                        if (timer?.runningHere) await timer.stop();
                        say(`Passed to ${personName(to)}. It's off your My jobs and in theirs`); setPassTo({ ...passTo, [q.id]: "" }); await load(); onPassed?.(); }}>Pass it on</button></div> : null}
                  </div> : <div className="note qwait">Waiting for {personName(q.to_id) || "a manager"} to respond.
                    {canAnswerAll && !readOnly && !q.answered_at ? closing[q.id] === undefined
                      ? <div style={{ marginTop: 8 }}><button type="button" disabled={busy} title="Close this query without waiting for a reply" onClick={() => setClosing({ ...closing, [q.id]: "" })}>✓ Close query</button></div>
                      : <div className="qreply" style={{ marginTop: 8 }}><textarea aria-label="Closing note" placeholder="Closing note (optional), e.g. Sorted on a call with Meenal" value={closing[q.id] ?? ""} onChange={(e) => setClosing({ ...closing, [q.id]: e.target.value })} />
                        <div className="row"><span style={{ flex: 1 }} /><button type="button" onClick={() => setClosing({ ...closing, [q.id]: undefined })}>Cancel</button><button type="button" className="primary" disabled={busy} onClick={() => closeQuery(q)}>Close query</button></div></div> : null}</div>}</div>);

  if (tasks) {
    // Preparation in the order it happened: Initial review, then each query, then a Processing step after each answer.
    const irDoneAt = done.get(IR_DONE)?.done_at ?? null;
    const irMarked = IR_ITEMS.filter((i) => isMarked(IR_KEY(i))).length;
    const cqs = acts.filter((x) => x.kind === "comment" && x.body.startsWith("Client query: ")).map((x) => ({
      a: x, replied: acts.find((y) => y.kind === "status" && y.from_value === "client_query" && y.created_at > x.created_at)?.created_at ?? null }));
    // The client asked for changes at signing: the job went back to processing.
    const chs = acts.filter((x) => x.kind === "comment" && x.body.startsWith("Client changes: "));
    const after1 = (t: string) => new Date(Date.parse(t) + 1).toISOString();
    const ansAt = (q: Query) => replies.find((r) => r.parent_id === q.id)?.created_at ?? q.answered_at;
    const raised = [...questions.map((q) => q.created_at), ...cqs.map((c) => c.a.created_at)].sort();
    type Ev = { t: string; kind: "iq"; q: Query } | { t: string; kind: "cq"; c: (typeof cqs)[number] } | { t: string; kind: "ch"; a: (typeof chs)[number] } | { t: string; kind: "proc"; afterQuery: boolean; afterChanges?: boolean; afterReview?: boolean };
    const evs: Ev[] = [
      ...questions.map((q) => ({ t: q.created_at, kind: "iq" as const, q })),
      ...cqs.map((c) => ({ t: c.a.created_at, kind: "cq" as const, c })),
      ...(irDoneAt && (!raised[0] || irDoneAt <= raised[0]) ? [{ t: irDoneAt, kind: "proc" as const, afterQuery: false }] : []),
      ...questions.map((q) => ({ t: ansAt(q), rv: q.body.startsWith(IRV) })).filter((x): x is { t: string; rv: boolean } => !!x.t).map(({ t, rv }) => ({ t, kind: "proc" as const, afterQuery: true, afterReview: rv })),
      ...cqs.map((c) => c.replied).filter((t): t is string => !!t).map((t) => ({ t, kind: "proc" as const, afterQuery: true })),
      ...chs.map((a) => ({ t: a.created_at, kind: "ch" as const, a })),
      ...chs.map((a) => ({ t: after1(a.created_at), kind: "proc" as const, afterQuery: false, afterChanges: true })),
    ].sort((x, y) => x.t.localeCompare(y.t));
    const procIdx = evs.map((e, k) => (e.kind === "proc" ? k : -1)).filter((k) => k >= 0);
    const lastProc = procIdx[procIdx.length - 1];
    const lastIsIr = !evs.length;
    const irRow: PrepRow = { kind: "ir", n: 1, afterQuery: false, current: tasks.active && lastIsIr, done: !lastIsIr || !tasks.active, hours: tasks.prepTime(null, evs[0]?.t ?? null),
      marked: irMarked, total: IR_ITEMS.length,
      complete: async () => { if (timer?.runningHere) await timer.stop(); await supabase.from("job_checks").delete().eq("job_id", job.id).eq("item", IR_DONE);
        const { error } = await supabase.from("job_checks").insert({ job_id: job.id, item: IR_DONE, done_by: meId, done_at: new Date().toISOString() }); if (error) { say(`Not saved: ${error.message}`, true); return; } say("Initial review complete. Processing is next: press Start when you begin"); load(); } };
    let pn = 1;
    const iqEl = (q: Query) => {
          const rs = replies.filter((r) => r.parent_id === q.id);
          // Only the person the query was raised to can respond. A query to "a manager" (nobody named) can be answered by any manager.
          const mine = q.to_id ? q.to_id === meId : canAnswerAll || q.author_id !== meId;
          const answered = rs.length > 0 || !!q.answered_at;
          const isRv = q.body.startsWith(IRV);
          return (
            <li key={q.id} className={`task iq${isRv ? " irv" : ""}${answered ? " answered" : ""}`}>
              <div className="taskhead"><span className="tdot">{answered ? "✓" : "?"}</span>
                <div style={{ minWidth: 0, flex: 1 }}><div className="tkt">{isRv ? "Internal review" : "Internal query"} · {personName(q.author_id) || "Someone"} → {personName(q.to_id) || "a manager"}</div>
                  <div className="tks">{isRv ? "Sent" : "Raised"} {when(q.created_at)}{rs[0] ? ` · ${isRv ? "reviewed" : "answered"} ${when(rs[0].created_at)}` : ""}</div></div>
                {queryHours?.(q) ? <span className="tasktime mono" title="Time logged answering this query">{fmtHm(queryHours(q))}</span> : null}
                <span className={`pill ${answered ? "ok" : isRv ? "info" : "danger"}`}>{answered ? (isRv ? "Reviewed" : "Answered") : isRv ? "Waiting for review" : "Open"}</span></div>
              <div className="qpair">
                <div className="qcol ask"><div className="qhead"><span className={`pill ${isRv ? "info" : "danger"}`}>{isRv ? "Please review" : "Query"}</span> {personName(q.author_id) || "Someone"}</div><div className="qbody">{isRv ? q.body.slice(IRV.length) || "Please check my work on this job." : q.body}</div>{fileChip(q.file_id)}</div>
                {ansCol(q, rs, mine)}
              </div>
            </li>);
    };
    const cqEl = ({ a: x, replied }: (typeof cqs)[number]) => (
      <li key={x.id} className={`task iq cq${replied ? " answered" : ""}`}>
        <div className="taskhead"><span className="tdot">{replied ? "✓" : "?"}</span>
          <div style={{ minWidth: 0, flex: 1 }}><div className="tkt">Client query · {personName(x.actor_id) || "Someone"} → client</div>
            <div className="tks">Raised {when(x.created_at)}{replied ? ` · client replied ${when(replied)}` : ""}</div></div>
          {(() => { const n = inbound.filter((m) => m.created_at > x.created_at).reduce((t, m) => t + (m.files?.length ?? 0), 0); return n ? <span className="pill info clip" title={`The client attached ${n} file${n === 1 ? "" : "s"} (saved in Files)`}>📎 {n}</span> : null; })()}
          <span className={`pill ${replied ? "ok" : "warn"}`}>{replied ? "Replied" : "Waiting on client"}</span></div>
        <div className="qpair">
          <div className="qcol ask"><div className="qhead"><span className="pill warn">Client query</span> {personName(x.actor_id) || "Someone"}</div><div className="qbody">{x.body.replace(/^Client query: /, "")}</div></div>
          <div className="qcol ans">{inbound.filter((m) => m.created_at > x.created_at).map((m) => (
            <MailReply key={m.id} m={m} when={when} />))}
            {replied ? <div className="note">The client replied {when(replied)}. Processing continues below.</div>
            : !readOnly && tasks.onClientReplied && job.status === "client_query" ? <div className="qreply"><p className="note" style={{ margin: "0 0 8px" }}>When the client answers, press Client replied. A new Processing task opens for the preparer.</p><button type="button" className="primary" onClick={tasks.onClientReplied}>Client replied</button></div>
            : <div className="note qwait">Waiting for the client to reply.</div>}</div>
        </div>
      </li>);
    return (
    <div className="jobbrief" onKeyDown={(e) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault(); }}>
      <ol className="tasks" ref={tasksRef} onClick={foldTask}>
        <li className={`task prep${irRow.current ? " now" : ""}`}>{tasks.head(irRow)}{IR_ITEMS.length ? <div className="taskbody"><section className="briefsec">
          <h3>Checklist <span className="note">{irMarked} of {IR_ITEMS.length} done</span></h3>
          <ul className="checklist">{IR_ITEMS.map((i) => itemEl(IR_KEY(i), i))}</ul></section></div> : null}</li>
        {evs.map((e, k) => {
          if (e.kind === "iq") return iqEl(e.q);
          if (e.kind === "cq") return cqEl(e.c);
          if (e.kind === "ch") return (
            <li key={e.a.id} className="task iq cq answered">
              <div className="taskhead"><span className="tdot">↺</span>
                <div style={{ minWidth: 0, flex: 1 }}><div className="tkt">Client asked for changes · reopened by {personName(e.a.actor_id) || "someone"}</div>
                  <div className="tks">{when(e.a.created_at)}</div></div>
                <span className="pill warn">Reopened</span></div>
              <div className="qpair"><div className="qcol ask"><div className="qhead"><span className="pill warn">Changes</span></div><div className="qbody">{e.a.body.replace(/^Client changes: /, "")}</div></div></div>
            </li>);
          const isLast = k === lastProc && k === evs.length - 1;
          const row: PrepRow = { kind: "proc", n: ++pn, afterQuery: e.afterQuery, afterChanges: e.afterChanges, afterReview: e.afterReview, current: tasks.active && isLast, done: !isLast || !tasks.active,
            hours: tasks.prepTime(e.t, evs[k + 1]?.t ?? null), marked: markedN, total: items.length };
          return <li key={`p${e.t}`} className={`task prep${row.current ? " now" : ""}`}>{tasks.head(row)}{k === lastProc ? <div className="taskbody">{checklistEl}</div> : null}</li>;
        })}
        {!readOnly && !missing && job.status === "in_progress" && !!irDoneAt && (job.assignee_id === meId || canAnswerAll) ? <li className="task irvadd">
          <div className="taskhead"><span className="tdot">👥</span>
            <div style={{ minWidth: 0, flex: 1 }}><div className="tkt">Internal review (optional)</div>
              <div className="tks">Ask a team member to check your work before it goes to {personName(job.reviewer_id) || "the reviewer"} for review</div></div>
            {!irv.open ? <button type="button" onClick={() => setIrv({ ...irv, open: true })}>Send for internal review</button> : null}</div>
          {irv.open ? <div className="taskbody"><div className="qnew">
            <label className="f" style={{ maxWidth: 280 }}>Who checks it<select id="irv-to" value={irv.to} onChange={(e) => setIrv({ ...irv, to: e.target.value })}>
              <option value="">Choose a team member…</option>{team.filter((p) => p.id !== meId && p.id !== job.reviewer_id).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></label>
            <textarea id="irv-body" placeholder="What should they check? e.g. Please check the GST coding on the fuel and vehicle expenses." value={irv.body} onChange={(e) => setIrv({ ...irv, body: e.target.value })} />
            <div className="row"><button type="button" className="link" onClick={() => setIrv({ open: false, to: "", body: "" })}>Cancel</button><span style={{ flex: 1 }} />
              <button type="button" className="primary" disabled={busy || !irv.to} onClick={async () => { const to = irv.to; if (await post({ body: `${IRV}${irv.body.trim() || "Please check my work on this job."}`, to_id: to }, null)) { setIrv({ open: false, to: "", body: "" }); say(`Sent to ${personName(to)} for internal review. Your timer stopped; a new Processing task opens when they reply`); } }}>Send for internal review</button></div>
            <span className="note">Only {irv.to ? personName(irv.to) : "the person you pick"} can reply. When they send their comments, a new Processing task opens for you to make any fixes, then Complete preparation sends it to {personName(job.reviewer_id) || "the reviewer"}.</span>
          </div></div> : null}
        </li> : null}
        <ReviewNotes asTasks job={job} meId={meId} canAnswerAll={canAnswerAll} readOnly={readOnly} supabase={supabase} personName={personName} say={say} />
        {!readOnly && !missing ? <li className="task add">{askOpen ? askForm : <><button type="button" onClick={() => setAskOpen(true)}>? Raise a query (internal or client)</button>
          {(inbound.length || lastOut) && askClient.ok && cqPractice ? <button type="button" style={{ marginLeft: 8 }} onClick={() => { setAskKind("client"); setMail({ ready: null, to: "", subject: "", body: "", touched: false }); setAskOpen(true); }}>↩ Send follow-up email to client</button> : null}</>}</li> : null}
        {tasks.after(Object.fromEntries((["review", "audit", "sign", "lodge"] as const).map((k) => {
          const ls = lists[k]; const m = ls.filter((i) => isMarked(KEY[k](i))).length;
          return [k, { marked: m, total: ls.length, done: m >= ls.length,
            el: !ls.length ? null : <section className="briefsec stagecheck"><h3>Checklist <span className="note">{m} of {ls.length} done</span></h3><ul className="checklist">{ls.map((i) => itemEl(KEY[k](i), i))}</ul></section> }];
        })) as StageLists)}
      </ol>
    </div>
  ); }

  return (
    <div className="jobbrief" onKeyDown={(e) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault(); }}>
      {showInfo ? <div className="briefline">
        <strong>{clientName}</strong><span>{svcLabel(job.service)} {job.period}</span>
        <span className={d !== null && d < 0 ? "danger" : ""}>Due {job.due_date ? fmtDate(job.due_date) : "not set"}{d !== null && d < 0 ? ` (${-d} days overdue)` : ""}</span>
        {job.priority === "high" ? <span className="pill danger">High priority</span> : null}
        <span className={`pill ${statusOf(job).cls}`}>{statusOf(job).label}</span>
        <span className="note">Assigned {personName(job.assignee_id) || "nobody"} · Reviewer {personName(job.reviewer_id ?? null) || "none"}{job.needs_signature === false ? " · No client signature needed" : ""}</span>
      </div> : null}
      {showInfo && job.notes?.trim() ? <div className="briefnotes"><span className="lbl2">Notes from your manager</span><div>{job.notes}</div></div> : null}

      {checklistEl}

      <ReviewNotes job={job} meId={meId} canAnswerAll={canAnswerAll} readOnly={readOnly} supabase={supabase} personName={personName} say={say} />

      <section className="briefsec">
        <h3>Internal queries{questions.length ? ` (${questions.length})` : ""}</h3>
        {missing ? <p className="note">Run the database update for job queries in Supabase to switch these on.</p> : <>
          {questions.length ? <ul className="qthread">{questions.map((q) => {
            const rs = replies.filter((r) => r.parent_id === q.id);
            // Only the person the query was raised to can respond. A query to "a manager" (nobody named) can be answered by any manager.
          const mine = q.to_id ? q.to_id === meId : canAnswerAll || q.author_id !== meId;
            return (
              <li key={q.id}>
                <div className="qcol ask"><div className="qhead"><span className="pill danger">Query</span> {personName(q.author_id) || "Someone"}{q.to_id ? ` → ${personName(q.to_id)}` : ""} · {when(q.created_at)}</div>
                  <div className="qbody">{q.body}</div>{fileChip(q.file_id)}</div>
                {ansCol(q, rs, mine)}
              </li>); })}</ul> : <p className="note" style={{ margin: "0 0 10px" }}>No queries on this job yet.</p>}
          {!readOnly ? askForm : null}
        </>}
      </section>
    </div>
  );
}

/** A client's email reply on the client query card: their message, with their signature and disclaimer folded away. */
function MailReply({ m, when }: { m: { id: string; from_addr: string | null; body: string; files: string[]; created_at: string }; when: (t: string) => string }) {
  const [open, setOpen] = useState(false);
  const { main, sig } = splitMail(m.body);
  const n = m.files?.length ?? 0;
  return (
    <div className="qreplymail">
      <div className="qhead"><span className="pill ok">Client email</span> {m.from_addr ?? ""} <span className="note">{when(m.created_at)}</span></div>
      <div className="qbody" style={{ whiteSpace: "pre-wrap" }}>{main || "(no text)"}</div>
      {sig ? <>
        <button type="button" className="link sigtoggle" onClick={() => setOpen(!open)}>{open ? "Hide signature" : "Show signature"}</button>
        {open ? <div className="qbody mailsig" style={{ whiteSpace: "pre-wrap" }}>{sig}</div> : null}</> : null}
      {n ? <div className="mailfiles">{m.files.map((f) => <span key={f} className="chip">📄 {f}</span>)}<span className="note">Saved in Files</span></div> : null}
    </div>
  );
}
