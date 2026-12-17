"use client";
import { useEffect, useState, type ReactNode } from "react";
import type { createClient } from "@/lib/supabase/client";
import type { Job, JobTimer } from "@/lib/types";
import { ST, statusOf, daysFrom, fmtDate, svcLabel, todayISO, isSigned } from "@/lib/domain";
import { localMinutes, localTime, officeOf } from "@/lib/office";
import PayCards from "./PayCards";
import { MyReviewNotes, type MyNote } from "./MyReviewNotes";

type SB = ReturnType<typeof createClient>;
const WEEK_TARGET = 6 * 8.25;
const hm = (h: number) => { const m = Math.round(h * 60); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`; };
const elapsed = (from: string, now: number) => { const m = Math.max(0, Math.floor((now - Date.parse(from)) / 60000)); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`; };
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const monday = () => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return iso(d); };

interface Note { id: string; job_id: string; severity: string; category: string; body: string; author_id: string | null; created_at: string }
type YearNote = MyNote;
interface Stats { firstIn: string | null; daysAt: number; week: number; notes: Note[] | null;
  /** Days this month the first log-in was after the office late time (an approved late request doesn't count). */
  late: { date: string; at: string }[];
  /** Review notes raised against me since 1 January (null if review notes aren't switched on). */
  yearNotes: YearNote[] | null;
  /** Times a reviewer sent one of my jobs back since 1 January, and how many of those were this month. */
  sentBack: { year: number; month: number } | null }
type Kind = "all" | "overdue" | "iq" | "review" | "sign" | "notes";

/** Staff home: today's log-in and suggested log-out, this month's numbers, and the task list, most urgent first. */
export default function StaffHome({ supabase, meId, firstName, jobs: allJobs, closedThisMonth, closedLastMonth, running, runningJob, busy, onHandReview, clientLine, personName, wasStarted,
  onOpen, onStart, onStop, onApprove, onSendBack, onSentForSign, onSigned, onClientSigned, onReplied, onAnswer, onPayroll, statusEl, askedBy, top, children, unassigned = [], onTake, byStatus }: {
  supabase: SB; meId: string; firstName: string; jobs: Job[]; closedThisMonth: number; closedLastMonth: number; running: JobTimer | null; runningJob?: Job; busy: boolean; onHandReview?: (j: Job) => void;
  clientLine: (j: Job) => [string, string]; personName: (id: string | null) => string; wasStarted: (j: Job) => boolean;
  onOpen: (j: Job) => void; onStart: (j: Job) => void; onStop: () => void; onApprove: (j: Job) => void; onSendBack: (j: Job) => void;
  onSentForSign: (j: Job) => void; onSigned: (j: Job) => void; onClientSigned?: (j: Job) => void; onReplied: (j: Job) => void; onAnswer: (j: Job) => void; onPayroll: () => void;
  statusEl: (j: Job) => ReactNode; children?: ReactNode;
  /** Shown above the task list (e.g. client email replies). */
  top?: ReactNode;
  /** Jobs with an internal query raised to me and not answered yet: job id → who asked. */
  askedBy?: Map<string, string | null>;
  /** Open jobs nobody (active) is assigned to, most urgent first, and how to take one. */
  unassigned?: Job[]; onTake?: (j: Job) => void;
  /** "My jobs by status" strip, shown under the number tiles. */
  byStatus?: ReactNode;
}) {
  // Pay runs get their own box below the task list, not mixed into it.
  const jobs = allJobs.filter((j) => j.service !== "payroll");
  const [s, setS] = useState<Stats | null>(null);
  const [showNotes, setShowNotes] = useState(false);
  const [kind, setKind] = useState<Kind>("all");
  const [all, setAll] = useState(false);
  const [q, setQ] = useState("");
  const [pq, setPq] = useState("");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(t); }, []);
  useEffect(() => {
    let live = true;
    (async () => {
      const month = `${todayISO().slice(0, 7)}-01`;
      const yearStart = new Date(`${todayISO().slice(0, 4)}-01-01T00:00:00`).toISOString();
      const [a, e, rn, prof, lr, yn, sb] = await Promise.all([
        supabase.from("attendance").select("clock_in,work_date").eq("user_id", meId).gte("work_date", month).order("clock_in"),
        supabase.from("timesheet_entries").select("hours").eq("user_id", meId).gte("work_date", monday()).lte("work_date", todayISO()),
        supabase.from("review_notes").select("id,job_id,severity,category,body,author_id,created_at").eq("to_id", meId).eq("status", "open").order("created_at"),
        supabase.from("profiles").select("work_location").eq("id", meId).maybeSingle(),
        supabase.from("late_requests").select("work_date,status").eq("user_id", meId).gte("work_date", month),
        supabase.from("review_notes").select("id,job_id,severity,category,body,status,created_at,fixed_by,author_id").eq("to_id", meId).gte("created_at", yearStart).order("created_at", { ascending: false }),
        supabase.from("job_activity").select("job_id,created_at").eq("kind", "status").eq("from_value", "review").in("to_value", ["in_progress", "not_started", "waiting"]).gte("created_at", yearStart),
      ]);
      const att = (a.data as { clock_in: string; work_date: string }[] | null) ?? [];
      const last = att[att.length - 1];
      // Today's shift: the first log-in on the latest work day, if that day started in the last 16 hours.
      const first = last && now - Date.parse(last.clock_in) < 16 * 3600e3 ? att.find((x) => x.work_date === last.work_date)?.clock_in ?? null : null;
      const week = ((e.data as { hours: number }[] | null) ?? []).reduce((t, r) => t + (Number(r.hours) || 0), 0);
      const office = officeOf(prof.data as { work_location?: string | null } | null);
      const excused = new Set(((lr.data as { work_date: string; status: string }[] | null) ?? []).filter((x) => x.status === "approved").map((x) => x.work_date));
      const firstOf = new Map<string, string>(); att.forEach((x) => { const f = firstOf.get(x.work_date); if (!f || x.clock_in < f) firstOf.set(x.work_date, x.clock_in); });
      const late = [...firstOf.entries()].sort(([x], [y]) => x.localeCompare(y)).filter(([date, f]) => localMinutes(f, office) > office.lateAfter && !excused.has(date)).map(([date, at]) => ({ date, at: localTime(at, office) }));
      // Sent back: a reviewer moved one of my jobs from Review back to a working stage.
      const back = (sb.data as { job_id: string; created_at: string }[] | null) ?? [];
      let sentBack: Stats["sentBack"] = null;
      if (!sb.error) {
        const ids = [...new Set(back.map((x) => x.job_id))];
        const mine = new Set<string>();
        for (let i = 0; i < ids.length; i += 200) {
          const { data } = await supabase.from("jobs").select("id").eq("assignee_id", meId).in("id", ids.slice(i, i + 200));
          ((data as { id: string }[] | null) ?? []).forEach((x) => mine.add(x.id));
        }
        const mb = back.filter((x) => mine.has(x.job_id));
        sentBack = { year: mb.length, month: mb.filter((x) => x.created_at.slice(0, 7) === todayISO().slice(0, 7)).length };
      }
      if (live) setS({ firstIn: first, daysAt: firstOf.size, week, notes: rn.error ? null : (rn.data as Note[]), late,
        yearNotes: yn.error ? null : (yn.data as YearNote[]), sentBack });
    })();
    return () => { live = false; };
    // Re-read when the running job changes: stopping a job adds time to the timesheet.
  }, [supabase, meId, running?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const signer = (j: Job) => (j.sign_owner ?? j.reviewer_id ?? j.assignee_id) === meId;
  const isReview = (j: Job) => j.status === "review" && (j.reviewer_id === meId || (!j.reviewer_id && j.assignee_id === meId));
  const isPay = (j: Job) => j.service === "payroll";
  const isSign = (j: Job) => !isPay(j) && j.status === "to_lodge" || j.status === "sent_for_sign" || j.status === "client_query";
  const over = (j: Job) => !!j.due_date && daysFrom(j.due_date) < 0;
  const asked = (j: Job) => !!askedBy?.has(j.id);
  const noteJobs = new Set((s?.notes ?? []).map((n) => n.job_id));
  const ordered = [...jobs].sort((a, b) => (a.id === running?.job_id ? -1 : b.id === running?.job_id ? 1 : 0)
    || Number(over(b)) - Number(over(a)) || Number(b.priority === "high") - Number(a.priority === "high") || (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999"));
  const rank = new Map(ordered.map((j, i) => [j.id, i + 1]));
  const PILLS: [Kind, string, (j: Job) => boolean, boolean][] = [
    ["all", "All", () => true, false],
    ["overdue", "Overdue", over, true],
    ["iq", "Internal queries to me", asked, true],
    ["review", "To review", isReview, false],
    ["sign", "Signing & client queries", isSign, false],
    ...(s?.notes ? [["notes", "Review notes", (j: Job) => noteJobs.has(j.id), true] as [Kind, string, (j: Job) => boolean, boolean]] : []),
  ];
  const f = PILLS.find((p) => p[0] === kind)?.[2] ?? (() => true);
  // Coming up later: not started yet and due more than 7 days away. "All" still lists them (at the bottom, by due date); the box below is a heads-up.
  const isLater = (j: Job) => j.status === "not_started" && !!j.due_date && daysFrom(j.due_date) > 7 && running?.job_id !== j.id && !asked(j) && !noteJobs.has(j.id);
  const later = ordered.filter(isLater).sort((a, b) => (a.due_date ?? "").localeCompare(b.due_date ?? ""));
  // Search the task list: client name, job type, period or status.
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (j: Job) => { if (!words.length) return true; const t = `${clientLine(j).join(" ")} ${svcLabel(j.service)} ${j.period} ${statusOf(j).label}`.toLowerCase(); return words.every((w) => t.includes(w)); };
  const list = ordered.filter((j) => f(j) && !isPay(j) && hit(j));
  const shown = all ? list : list.slice(0, 10);
  const payList = allJobs.filter(isPay).sort((a, b) => (a.id === running?.job_id ? -1 : b.id === running?.job_id ? 1 : 0)
    || Number(over(b)) - Number(over(a)) || (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999"));

  const openNotes = s?.notes?.length ?? 0;

  const sub = (j: Job) => {
    if (running?.job_id === j.id) return <><span className="runtxt">● Running {elapsed(running.started_at, now)}</span> · {ST[j.status]?.label}</>;
    if (asked(j)) return `Internal query from ${personName(askedBy!.get(j.id) ?? null) || "someone"}: answer it on the job`;
    if (isReview(j)) return j.assignee_id && j.assignee_id !== meId ? `Prepared by ${personName(j.assignee_id)}` : "Review";
    if (j.status === "internal_query") return j.assignee_id !== meId ? `With ${personName(j.assignee_id)} for an internal query` : j.query_from ? `Internal query from ${personName(j.query_from)}` : "Internal query raised: waiting for the answer";
    if (isPay(j) && j.status === "to_lodge") return j.super_done_at ? "Super paid: lodge the STP pay event" : "Pay run approved: pay super, then confirm it";
    if (j.status === "with_auditor") return "With the auditor: log any auditor queries on the job, then Audit report received";
    if (j.status === "auditor_query") return `Auditor query open${j.audit_queries?.filter((q) => !q.done_at).length ? ` (${j.audit_queries.filter((q) => !q.done_at).length})` : ""}: answer it, then mark it answered on the job`;
    if (j.status === "to_lodge") return "Approved: send it to the client for signing";
    if (j.status === "sent_for_sign" || j.status === "client_query") {
      const d = j.sign_sent_at ? Math.floor((now - Date.parse(j.sign_sent_at)) / 864e5) : 0;
      return `${j.status === "client_query" ? "Query sent to the client" : "Sent for signing"} ${d ? `${d} day${d === 1 ? "" : "s"} ago` : "today"}${d >= 2 ? ": follow up" : ""}`;
    }
    const n = noteJobs.has(j.id) ? (s?.notes ?? []).filter((x) => x.job_id === j.id).length : 0;
    return `${wasStarted(j) ? statusOf(j).label : "Not started yet"}${n ? ` · ${n} review note${n === 1 ? "" : "s"} to fix` : ""}`;
  };
  const due = (j: Job) => {
    if (!j.due_date) return <div className="tleft"><b className="muted">No due date</b></div>;
    const d = daysFrom(j.due_date);
    return <div className={`tleft ${d < 0 ? "danger" : d <= 2 ? "warn" : "ok"}`}><b>{d < 0 ? `${-d} day${d === -1 ? "" : "s"} overdue` : d === 0 ? "Due today" : `${d} day${d === 1 ? "" : "s"} left`}</b><small>{fmtDate(j.due_date)}</small></div>;
  };
  const timer = (j: Job, label = "Start") => running?.job_id === j.id
    ? <button type="button" disabled={busy} onClick={onStop}>Stop</button>
    : <button type="button" className="primary" disabled={busy} onClick={() => onStart(j)}>{label}</button>;
  const action = (j: Job) => {
    if (asked(j) && j.assignee_id !== meId && !isReview(j)) return <button type="button" className="primary" onClick={() => onOpen(j)}>Answer</button>;
    if (isReview(j)) return <>{timer(j, "Start review")}{onHandReview ? <button type="button" disabled={busy} title="Give this review to another team member" onClick={() => onHandReview(j)}>⇄ Swap</button> : null}{j.service === "payroll" ? <button type="button" onClick={onPayroll}>Sign off in Payroll</button> : <>
      <button type="button" disabled={busy} onClick={() => onSendBack(j)}>Send back</button>
      <button type="button" className="primary" disabled={busy} onClick={() => onApprove(j)}>{j.needs_signature === false ? "Approve & complete" : "Approve"}</button></>}</>;
    if (isPay(j) && j.status === "to_lodge") return <>{timer(j)}<button type="button" className="primary" onClick={() => onOpen(j)}>{j.super_done_at ? "Lodge STP" : "Confirm super"}</button></>;
    if (j.status === "with_auditor" || j.status === "auditor_query") return <>{timer(j)}<button type="button" className={j.status === "auditor_query" ? "primary" : undefined} onClick={() => onOpen(j)}>Open audit</button></>;
    if (j.status === "to_lodge") return <>{timer(j)}<button type="button" className="primary" disabled={busy} onClick={() => onSentForSign(j)}>Sent for signing</button></>;
    if (j.status === "sent_for_sign") return isSigned(j) ? <button type="button" className="primary" disabled={busy} onClick={() => onSigned(j)}>Lodged</button>
      : <button type="button" className="primary" disabled={busy} onClick={() => (onClientSigned ?? onSigned)(j)}>Client signed</button>;
    if (j.status === "client_query") return <button type="button" className="primary" disabled={busy} onClick={() => onReplied(j)}>Client replied</button>;
    if (j.status === "internal_query" && j.assignee_id !== meId) return <span className="pill danger">Away</span>;
    if (j.status === "internal_query" && j.query_from) return <>{timer(j)}<button type="button" disabled={busy} onClick={() => onAnswer(j)}>Send back</button></>;
    return timer(j);
  };
  const table = (rows: Job[]) => (
          <div style={{ overflowX: "auto" }}>
            <table className="jobtable"><thead><tr><th>Client · practice</th><th>Task</th><th>Due / time left</th><th>Status</th><th>Priority</th><th></th></tr></thead>
              <tbody>{rows.map((j) => { const [cn, cl] = clientLine(j); const r = rank.get(j.id) ?? 0; return (
                <tr key={j.id} className={`${running?.job_id === j.id ? "running" : ""}${over(j) ? " over" : ""}`}>
                  <td className="client">{cn}<div className="note">{cl}</div></td>
                  <td><button type="button" className="link jobname" onClick={() => onOpen(j)}>{svcLabel(j.service)} {j.period}{isReview(j) ? " · Review" : ""}</button>
                    <div className="note">{sub(j)}</div></td>
                  <td>{due(j)}</td>
                  <td>{isPay(j) && j.status === "to_lodge" ? <span className="pill warn">{j.super_done_at ? "STP to lodge" : "Super to pay"}</span> : showStatus(j) ? statusEl(j) : <span className={`pill ${statusOf(j).cls}`}>{statusOf(j).label}</span>}</td>
                  <td><span className={`rank${over(j) ? " hot" : ""}`} title={j.priority === "high" ? "High priority" : undefined}>{r}</span>{j.priority === "high" ? <span className="pill danger" style={{ marginLeft: 6 }}>High</span> : null}</td>
                  <td><div className="row" style={{ justifyContent: "flex-end", flexWrap: "nowrap" }}>{action(j)}</div></td>
                </tr>); })}</tbody></table>
          </div>);
  const showStatus = (j: Job) => !isReview(j) && !isSign(j) && !(j.status === "internal_query");

  return (
    <>
      <div className="pagehead staffhead">
        <div><h1>My tasks <span className="pill info" style={{ fontSize: 13, verticalAlign: "middle" }}>{jobs.length}</span></h1><p>{greetingFor(now)} {firstName}. Your work for today, most urgent first.</p></div>
        <div className="quickpills" style={{ margin: 0 }}>{PILLS.map(([k, l, pf, hot]) => { const n = ordered.filter(pf).length; return (
          <button key={k} type="button" className={kind === k ? "on" : undefined} onClick={() => setKind(k)}>{l} <i className={hot && n && kind !== k ? "hot" : undefined}>{n}</i></button>); })}</div>
      </div>

      <div className="stattiles six">
        {(() => { const l = s?.late ?? []; return (
          <div className="panel"><span className="lbl">Late coming</span><span className={`val${l.length > 2 ? " danger" : l.length ? " warn" : ""}`}>{s ? l.length : "…"} <small>day{l.length === 1 ? "" : "s"} this month</small></span>
            <span className="note">{!s ? "" : l.length ? l.slice(-3).map((d) => `${fmtDate(d.date).replace(/ \d{4}$/, "")} (${d.at})`).join(", ") : "On time every day this month"}</span></div>); })()}
        {(() => { const y = s?.yearNotes; const major = y?.filter((x) => x.severity === "major").length ?? 0; return (
          <button type="button" className="panel tilebtn" disabled={!y} onClick={() => setShowNotes(true)}><span className="lbl">Review notes</span>
            <span className={`val${major ? " danger" : y?.length ? " warn" : ""}`}>{!s ? "…" : y ? y.length : "—"}{major ? <small>· {major} major</small> : null}</span>
            <span className="note">{!s ? "" : !y ? "Review notes aren't switched on yet" : <>This year{openNotes ? ` · ${openNotes} still open` : ""}{y.length ? <> · <span className="seeall">See all ›</span></> : null}</>}</span></button>); })()}
        <div className="panel"><span className="lbl">Sent back from review</span><span className={`val${s?.sentBack?.year ? " warn" : ""}`}>{!s ? "…" : s.sentBack ? s.sentBack.year : "—"} <small>job{s?.sentBack?.year === 1 ? "" : "s"}</small></span>
          <span className="note">{s?.sentBack ? `This year · ${s.sentBack.month} this month` : ""}</span></div>
        <div className="panel"><span className="lbl">Pending jobs</span><span className="val">{allJobs.length}</span>
          <span className="note">{allJobs.filter((j) => j.status === "not_started").length} not started · {allJobs.filter((j) => j.status === "in_progress").length} in progress</span></div>
        {(() => { const od = allJobs.filter(over); const oldest = od.reduce((m, j) => Math.max(m, -daysFrom(j.due_date!)), 0); return (
          <div className="panel"><span className="lbl">Overdue jobs</span><span className={`val${od.length ? " danger" : ""}`}>{od.length}</span>
            <span className="note">{od.length ? `Oldest ${oldest} day${oldest === 1 ? "" : "s"} overdue` : "Nothing overdue"}</span></div>); })()}
        <div className="panel"><span className="lbl">Completed this month</span><span className="val ok">{closedThisMonth}</span><span className="note">Last month {closedLastMonth}</span></div>
      </div>
      {showNotes && s?.yearNotes ? <MyReviewNotes supabase={supabase} notes={s.yearNotes} personName={personName} clientLine={clientLine} onOpen={(j) => { setShowNotes(false); onOpen(j); }} onClose={() => setShowNotes(false)} /> : null}
      <div style={{ marginTop: 16 }}>{byStatus}</div>
      {(() => { if (!running) return null; const rj = runningJob ?? allJobs.find((j) => j.id === running.job_id); return (
        <div className="runbanner"><span className="rundot" aria-hidden="true">●</span>
          <div style={{ flex: 1, minWidth: 0 }}><span className="lbl">Running now</span>
            <b>{rj ? `${clientLine(rj)[0]} · ${svcLabel(rj.service)} ${rj.period}` : "A job"}</b>
            <span className="note">Started {new Date(running.started_at).toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" })}</span></div>
          <span className="runclock mono">{elapsed(running.started_at, now)}</span>
          {rj ? <button type="button" onClick={() => onOpen(rj)}>Open job</button> : null}
          <button type="button" className="primary" disabled={busy} onClick={onStop}>Stop</button></div>); })()}
      {top}
      <div className="panel tasklist">
        <div className="ph"><h2>Task list{payList.length ? " · other jobs" : ""}</h2>
          <input id="task-search" type="search" className="tasksearch" placeholder="🔍 Search tasks: client, job, period or status" value={q} onChange={(e) => { setQ(e.target.value); if (e.target.value) setAll(true); }} />
          <span className="note">Time left turns amber within 2 days and red once overdue</span></div>
        {!list.length && words.length ? <div className="empty"><strong>No task matches “{q.trim()}”.</strong>Try a client name, a job type like BAS, or a period like FY26.</div>
        : !list.length ? <div className="empty"><strong>{jobs.length ? (payList.length ? "No other jobs in this list." : "Nothing in this list.") : "No open jobs assigned to you."}</strong>{jobs.length ? "Pick another filter above." : "Jobs assigned to you show here, ready to start."}</div> : (
          table(shown))}
        <div className="count">Showing {shown.length} of {list.length}{list.length > shown.length ? <> · <button type="button" className="link" onClick={() => setAll(true)}>show all</button></> : null} · click a task to open its job page</div>
      </div>
      {s?.notes?.length ? <div className="panel tasklist" style={{ marginTop: 16 }}>
        <div className="ph"><h2>Review notes to fix <span className="pill danger">{s.notes.length}</span></h2><span className="note">Open the job, fix it, then mark the note fixed</span></div>
        <div style={{ overflowX: "auto" }}><table className="jobtable"><thead><tr><th>Client · job</th><th>From</th><th>Type</th><th>Note</th><th>Raised</th><th></th></tr></thead>
          <tbody>{s.notes.map((n) => { const j = jobs.find((x) => x.id === n.job_id); return (
            <tr key={n.id}><td className="client">{j ? clientLine(j)[0] : "A job"}<div className="note">{j ? `${svcLabel(j.service)} ${j.period}` : ""}</div></td>
              <td>{personName(n.author_id) || "—"}</td>
              <td><span className={`pill ${n.severity === "major" ? "danger" : "warn"}`}>{n.severity === "major" ? "Major" : "Minor"}</span><div className="note">{n.category}</div></td>
              <td style={{ whiteSpace: "pre-wrap", maxWidth: 420 }}>{n.body.length > 180 ? `${n.body.slice(0, 180)}…` : n.body}</td>
              <td className="note">{fmtDate(n.created_at.slice(0, 10))}</td>
              <td>{j ? <button type="button" className="primary" onClick={() => onOpen(j)}>Fix</button> : null}</td></tr>); })}</tbody></table></div>
      </div> : null}
      {payList.length ? <div className="panel paygroup" style={{ marginTop: 16 }}>
        <div className="ph"><h2>My pay runs <span className="pill info">{payList.length}</span></h2><input id="mypay-search" type="search" className="tasksearch" placeholder="🔍 Search my pay runs: client, preparer or stage" value={pq} onChange={(e) => setPq(e.target.value)} />
          <button type="button" onClick={onPayroll}>Open Payroll page</button></div>
        {(() => { const pw = pq.trim().toLowerCase().split(/\s+/).filter(Boolean); const rows = payList.filter((j) => !pw.length || pw.every((w) => `${clientLine(j)[0]} ${j.period} ${personName(j.assignee_id)} ${personName(j.reviewer_id)} ${j.super_done_at ? "stp to lodge" : j.status === "to_lodge" ? "super to confirm" : "processing"}`.toLowerCase().includes(w)));
          return rows.length ? <PayCards rows={rows} clientName={(id) => clientLine({ client_id: id } as Job)[0]} personName={personName} onOpen={onOpen} actions={action} runningId={running?.job_id ?? null} /> : <div className="empty"><strong>No pay run matches “{pq.trim()}”.</strong>Try a client name or the preparer.</div>; })()}
      </div> : null}
      <div className="grid2" style={{ marginTop: 16 }}>
        <div className="panel tasklist">
          <div className="ph"><h2>Unassigned jobs I can take <span className="pill info">{unassigned.length}</span></h2></div>
          {unassigned.length ? <div style={{ overflowX: "auto" }}><table className="jobtable"><thead><tr><th>Client</th><th>Job</th><th>Due</th><th></th></tr></thead>
            <tbody>{unassigned.slice(0, 8).map((j) => (
              <tr key={j.id}><td className="client">{clientLine(j)[0]}</td><td><button type="button" className="link jobname" onClick={() => onOpen(j)}>{svcLabel(j.service)} {j.period}</button></td>
                <td>{due(j)}</td><td>{onTake ? <button type="button" className="primary" disabled={busy} onClick={() => onTake(j)}>Take it</button> : null}</td></tr>))}</tbody></table></div>
            : <div className="empty"><strong>No unassigned jobs right now.</strong>New jobs nobody has taken show here.</div>}
          {unassigned.length > 8 ? <div className="count">Showing 8 of {unassigned.length} · the rest are in Jobs (Assigned to: Unassigned)</div> : null}
        </div>
        <div className="panel tasklist">
          <div className="ph"><h2>Coming up later <span className="pill info">{later.length}</span></h2><span className="note">Not started, due after the next 7 days</span></div>
          {later.length ? <div style={{ overflowX: "auto" }}><table className="jobtable"><thead><tr><th>Client · job</th><th>Due</th><th></th></tr></thead>
            <tbody>{later.slice(0, 8).map((j) => (
              <tr key={j.id}><td className="client">{clientLine(j)[0]}<div className="note"><button type="button" className="link" onClick={() => onOpen(j)}>{svcLabel(j.service)} {j.period}</button></div></td>
                <td>{due(j)}</td><td>{timer(j)}</td></tr>))}</tbody></table></div>
            : <div className="empty"><strong>Nothing coming up later.</strong>Jobs due after the next 7 days show here.</div>}
          {later.length > 8 ? <div className="count">Showing 8 of {later.length} · the rest are in Jobs</div> : null}
        </div>
      </div>
      {children}
    </>
  );
}

function greetingFor(now: number) { const h = new Date(now).getHours(); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; }
