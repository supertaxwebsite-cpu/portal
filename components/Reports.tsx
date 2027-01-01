"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Client, Job } from "@/lib/types";
import { SERVICES, fmtDate, isOpen, isSigned, statusOf, svcLabel } from "@/lib/domain";

/** The stage columns of the "Where jobs stand" table, left to right. */
const STAGES: { id: string; label: string; cls?: string; has: (j: Job) => boolean }[] = [
  { id: "ns", label: "Not started", has: (j) => j.status === "not_started" },
  { id: "ip", label: "In progress", has: (j) => j.status === "in_progress" },
  { id: "q", label: "Query", cls: "q", has: (j) => ["waiting", "internal_query", "client_query", "auditor_query"].includes(j.status) },
  { id: "rv", label: "In review", has: (j) => j.status === "review" },
  { id: "au", label: "With auditor", has: (j) => j.status === "with_auditor" },
  { id: "rs", label: "Ready for signing", has: (j) => j.status === "to_lodge" },
  { id: "ss", label: "Sent for sign", has: (j) => j.status === "sent_for_sign" && !isSigned(j) },
  { id: "rl", label: "Ready to lodge", has: (j) => isSigned(j) },
];
const stageOf = (j: Job) => STAGES.findIndex((s) => s.has(j));
const DAY = 86400000;
const today = () => new Date().toISOString().slice(0, 10);
const daysSince = (t: string) => Math.max(0, Math.floor((Date.now() - new Date(t).getTime()) / DAY));
const isOverdue = (j: Job) => !!j.due_date && j.due_date < today();

const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** Financial year (July to June, named by the June year) and quarter (Q1 = Jul–Sep) read from a job's period,
 *  e.g. "FY2026", "Q1 FY27", "Annual GST FY25", "Nov 2026", "Pay 15 Nov 2026", "Pay 30-11-26". */
export function periodInfo(period: string): { fy: number | null; q: number | null } {
  const p = (period || "").toLowerCase();
  const fromMonth = (m: number, y: number) => ({ fy: m >= 7 ? y + 1 : y, q: m >= 7 ? (m <= 9 ? 1 : 2) : (m <= 3 ? 3 : 4) });
  let m = p.match(/\bq([1-4])\s*fy\s*(\d{2,4})\b/);
  if (m) return { fy: m[2].length === 2 ? 2000 + Number(m[2]) : Number(m[2]), q: Number(m[1]) };
  m = p.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{4})\b/);
  if (m) return fromMonth(MON.indexOf(m[1]) + 1, Number(m[2]));
  m = p.match(/\b(\d{1,2})-(\d{1,2})-(\d{2})\b/);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return fromMonth(Number(m[2]), 2000 + Number(m[3]));
  m = p.match(/\bfy\s*(\d{4}|\d{2})\b/);
  if (m) return { fy: m[1].length === 2 ? 2000 + Number(m[1]) : Number(m[1]), q: null };
  return { fy: null, q: null };
}

function csv(name: string, rows: unknown[][]) {
  const q = (x: unknown) => `"${String(x ?? "").replace(/"/g, '""')}"`;
  const blob = new Blob(["\ufeff" + rows.map((r) => r.map(q).join(",")).join("\r\n")], { type: "text/csv" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${name}-${today()}.csv`; a.click(); URL.revokeObjectURL(a.href);
}

type Opt = { v: string; l: string };
/** A filter that takes several ticks. Nothing ticked means "all". */
function MultiPick({ label, all, opts, value, onChange }: { label: string; all: string; opts: Opt[]; value: string[]; onChange: (v: string[]) => void }) {
  const [openPop, setOpenPop] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!openPop) return;
    const off = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpenPop(false); };
    document.addEventListener("mousedown", off); return () => document.removeEventListener("mousedown", off);
  }, [openPop]);
  const names = opts.filter((o) => value.includes(o.v)).map((o) => o.l);
  const text = !names.length ? all : names.length <= 2 ? names.join(", ") : `${names.length} ${label.toLowerCase()}s`;
  const flip = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  return <div className="mpick" ref={ref}>
    <button type="button" aria-label={label} className={value.length ? "on" : ""} onClick={() => setOpenPop(!openPop)}>{text} <span className="caret">▾</span></button>
    {openPop ? <div className="mpop">
      <div className="mhead"><button type="button" className="btnlink" onClick={() => onChange(opts.map((o) => o.v))}>Tick all</button><button type="button" className="btnlink" onClick={() => onChange([])}>Clear</button></div>
      {opts.map((o) => <label key={o.v}><input type="checkbox" checked={value.includes(o.v)} onChange={() => flip(o.v)} /> {o.l}</label>)}
    </div> : null}
  </div>;
}

type Filters = { fy: string[]; q: string[]; svc: string[]; entity: string[]; practice: string[]; person: string[] };
const NOF: Filters = { fy: [], q: [], svc: [], entity: [], practice: [], person: [] };
const same = (a: Filters, b: Filters) => (Object.keys(a) as (keyof Filters)[]).every((k) => a[k].length === b[k].length && a[k].every((x) => b[k].includes(x)));
const anyF = (f: Filters) => Object.values(f).some((x) => x.length);

const heat = (n: number, max: number, q?: boolean) => !n ? "h0" : q ? "hw" : n / max > 0.6 ? "h4" : n / max > 0.3 ? "h3" : n / max > 0.1 ? "h2" : "h1";
const ageCls = (d: number) => d >= 21 ? "hr" : d >= 14 ? "hw" : "rage";

type Tab = "stand" | "stuck";

export default function Reports({ jobs, clients, personName, onOpenJob }: {
  jobs: Job[]; clients: Client[]; personName: (id: string | null) => string; onOpenJob: (j: Job) => void;
}) {
  const [tab, setTab] = useState<Tab>("stand");
  // draft = the ticks being chosen; f = the report on screen. "Generate report" copies draft into f.
  const [draft, setDraft] = useState<Filters>(NOF);
  const [f, setF] = useState<Filters>(NOF);
  const setD = (k: keyof Filters) => (v: string[]) => setDraft((d) => ({ ...d, [k]: v }));
  // The detail list: a job type and, optionally, one stage.
  const [pick, setPick] = useState<{ svc: string; stage: number } | null>(null);
  const [q, setQ] = useState("");
  const [minDays, setMinDays] = useState(14);
  const pickKey = pick ? `${pick.svc}:${pick.stage}` : "";
  useEffect(() => { if (pickKey) setTimeout(() => document.getElementById("r-detail")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); }, [pickKey]);

  const clientById = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const cname = (j: Job) => clientById.get(j.client_id)?.name ?? "Deleted client";
  const practices = useMemo(() => [...new Set(clients.map((c) => c.practice).filter(Boolean) as string[])].sort(), [clients]);

  const open = useMemo(() => jobs.filter((j) => isOpen(j.status) && stageOf(j) >= 0), [jobs]);
  const info = useMemo(() => new Map(jobs.map((j) => [j.id, periodInfo(j.period)])), [jobs]);
  const periods = useMemo(() => [...new Set(open.map((j) => info.get(j.id)?.fy).filter(Boolean) as number[])].sort().reverse(), [open, info]);
  const svcOpts = useMemo(() => [...new Set(open.map((j) => j.service))].sort((a, b) => svcLabel(a).localeCompare(svcLabel(b))), [open]);
  const entities = useMemo(() => [...new Set(clients.map((c) => c.entity).filter(Boolean))].sort(), [clients]);
  const people = useMemo(() => [...new Set(open.flatMap((j) => [j.assignee_id, j.reviewer_id]).filter(Boolean) as string[])]
    .map((id) => ({ id, name: personName(id) })).sort((a, b) => a.name.localeCompare(b.name)), [open, personName]);

  const rows = useMemo(() => open.filter((j) => {
    const i = info.get(j.id); const c = clientById.get(j.client_id);
    return (!f.fy.length || f.fy.includes(String(i?.fy))) &&
      (!f.q.length || f.q.includes(String(i?.q))) &&
      (!f.svc.length || f.svc.includes(j.service)) &&
      (!f.entity.length || f.entity.includes(c?.entity ?? "")) &&
      (!f.practice.length || f.practice.includes(c?.practice ?? "")) &&
      (!f.person.length || f.person.includes(j.assignee_id ?? "") || f.person.includes(j.reviewer_id ?? ""));
  }), [open, f, clientById, info]);
  const dirty = !same(draft, f);
  const generate = () => { setF(draft); setPick(null); };
  const clearAll = () => { setDraft(NOF); setF(NOF); setPick(null); };
  const QS: Opt[] = [{ v: "1", l: "Q1 (Jul–Sep)" }, { v: "2", l: "Q2 (Oct–Dec)" }, { v: "3", l: "Q3 (Jan–Mar)" }, { v: "4", l: "Q4 (Apr–Jun)" }];
  const fyOpts: Opt[] = periods.map((p) => ({ v: String(p), l: `FY${p}` }));
  const svcO: Opt[] = svcOpts.map((s) => ({ v: s, l: svcLabel(s) }));
  const entO: Opt[] = entities.map((x) => ({ v: x, l: x }));
  const pracO: Opt[] = practices.map((x) => ({ v: x, l: x }));
  const pplO: Opt[] = people.map((p) => ({ v: p.id, l: p.name }));
  const showing = ([["fy", fyOpts], ["q", QS], ["svc", svcO], ["entity", entO], ["practice", pracO], ["person", pplO]] as [keyof Filters, Opt[]][])
    .filter(([k]) => f[k].length).map(([k, o]) => o.filter((x) => f[k].includes(x.v)).map((x) => x.l).join(" or ")).join(" · ");

  const svcs = useMemo(() => {
    const known = SERVICES.map((s) => s.id).filter((id) => rows.some((j) => j.service === id));
    const extra = [...new Set(rows.map((j) => j.service))].filter((id) => !known.includes(id));
    return [...known, ...extra].map((id) => {
      const js = rows.filter((j) => j.service === id);
      return { id, total: js.length, by: STAGES.map((s) => js.filter(s.has).length) };
    }).sort((a, b) => b.total - a.total);
  }, [rows]);
  const max = Math.max(1, ...svcs.flatMap((s) => s.by));
  const colTotal = STAGES.map((_, i) => svcs.reduce((t, s) => t + s.by[i], 0));

  const detail = useMemo(() => {
    if (!pick) return [];
    const t = q.trim().toLowerCase();
    return rows.filter((j) => (pick.svc === "*" || j.service === pick.svc) && (pick.stage < 0 || stageOf(j) === pick.stage) &&
      (!t || cname(j).toLowerCase().includes(t) || personName(j.assignee_id).toLowerCase().includes(t)))
      .sort((a, b) => stageOf(b) - stageOf(a) || cname(a).localeCompare(cname(b)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick, rows, q]);

  const stuck = useMemo(() => rows.filter((j) => isOverdue(j) || daysSince(j.updated_at) >= minDays)
    .sort((a, b) => Number(isOverdue(b)) - Number(isOverdue(a)) || daysSince(b.updated_at) - daysSince(a.updated_at)), [rows, minDays]);

  const tiles = [
    { n: rows.length, l: "Open jobs" },
    { n: rows.filter((j) => j.status === "review").length, l: "In review" },
    { n: rows.filter((j) => j.status === "sent_for_sign" && !isSigned(j)).length, l: "Waiting for signature" },
    { n: rows.filter(STAGES[2].has).length, l: "Waiting on a query", red: true },
    { n: rows.filter(isOverdue).length, l: "Overdue", red: true },
  ];

  const jobRow = (j: Job) => {
    const st = statusOf(j); const d = daysSince(j.updated_at);
    return <tr key={j.id}><td><a className="link" onClick={() => onOpenJob(j)}>{cname(j)}</a><div className="note">{svcLabel(j.service)} · {j.period}</div></td>
      <td><span className={`pill ${st.cls}`}>{st.label}</span></td><td>{personName(j.assignee_id) || "—"}</td><td>{personName(j.reviewer_id) || "—"}</td>
      <td className="n"><span className={`rcell ${ageCls(d)}`}>{d}</span></td>
      <td>{j.due_date ? isOverdue(j) ? <b className="latetxt">{fmtDate(j.due_date)} · overdue</b> : fmtDate(j.due_date) : "—"}</td></tr>;
  };
  const jobsCsv = (name: string, js: Job[]) => csv(name, [["Client", "Client type", "Practice", "Job type", "Period", "Stage", "Prepared by", "Reviewer", "Days since last update", "Due", "Overdue"],
    ...js.map((j) => [cname(j), clientById.get(j.client_id)?.entity ?? "", clientById.get(j.client_id)?.practice ?? "", svcLabel(j.service), j.period, statusOf(j).label, personName(j.assignee_id), personName(j.reviewer_id), daysSince(j.updated_at), j.due_date ?? "", isOverdue(j) ? "Yes" : ""])]);
  const pickTitle = pick ? `${pick.svc === "*" ? "All job types" : svcLabel(pick.svc)}${pick.stage >= 0 ? ` · ${STAGES[pick.stage].label}` : ""}` : "";
  const detailStages = pick ? STAGES.map((s, i) => ({ s, i, n: rows.filter((j) => (pick.svc === "*" || j.service === pick.svc) && s.has(j)).length })).filter((x) => x.n) : [];
  const detailAll = detailStages.reduce((t, x) => t + x.n, 0);
  const COLORS = ["#9fb4d9", "#4f7fe8", "#f5b942", "#8b5cf6", "#7c5cd6", "#0ea5e9", "#f97316", "#22a06b"];

  return (
    <div className="reports">
      <div className="pagehead"><div><h1>📊 Reports</h1><p>Where every open job stands. Click any number to see the jobs behind it.</p></div></div>
      <div className="rtabs">
        <button type="button" className={tab === "stand" ? "on" : ""} onClick={() => setTab("stand")}>Where jobs stand</button>
        <button type="button" className={tab === "stuck" ? "on" : ""} onClick={() => setTab("stuck")}>Stuck &amp; overdue{stuck.length ? ` (${stuck.length})` : ""}</button>
      </div>
      <div className="rfilters">
        <MultiPick label="Financial year" all="All financial years" opts={fyOpts} value={draft.fy} onChange={setD("fy")} />
        <MultiPick label="Quarter" all="All quarters" opts={QS} value={draft.q} onChange={setD("q")} />
        <MultiPick label="Job type" all="All job types" opts={svcO} value={draft.svc} onChange={setD("svc")} />
        {entities.length > 1 ? <MultiPick label="Client type" all="All client types" opts={entO} value={draft.entity} onChange={setD("entity")} /> : null}
        {practices.length > 1 ? <MultiPick label="Practice" all="All practices" opts={pracO} value={draft.practice} onChange={setD("practice")} /> : null}
        <MultiPick label="Team member" all="All team members" opts={pplO} value={draft.person} onChange={setD("person")} />
        <button type="button" className={`primary${dirty ? " pulse" : ""}`} disabled={!dirty} onClick={generate}>▶ Generate report</button>
        {anyF(draft) || anyF(f) ? <button type="button" className="btnlink" onClick={clearAll}>Clear filters</button> : null}
      </div>
      <div className="rshowing">{dirty ? <b>Ticks changed. Press Generate report to update the numbers.</b> : <>Showing: {showing || "all open jobs"} · {rows.length} job{rows.length === 1 ? "" : "s"}</>}
        <span className="sp" /><button type="button" onClick={() => jobsCsv("report-all-jobs", rows)}>⬇ Download all {rows.length} jobs</button></div>
      <div className="rtiles">{tiles.map((t) => <div key={t.l} className="panel"><b className={t.red && t.n ? "latetxt" : ""}>{t.n}</b><span>{t.l}</span></div>)}</div>

      {tab === "stand" ? <>
        <div className="panel rpanel">
          <div className="ph"><h2>Jobs by type and stage</h2><span className="sp" /><button type="button" onClick={() => csv("jobs-by-stage", [["Job type", ...STAGES.map((s) => s.label), "Total open"], ...svcs.map((s) => [svcLabel(s.id), ...s.by, s.total]), ["Total", ...colTotal, rows.length]])}>⬇ Download Excel</button></div>
          <div style={{ overflowX: "auto" }}><table className="rtable"><thead><tr><th>Job type</th>{STAGES.map((s) => <th key={s.id} className="n">{s.label}</th>)}<th className="n">Total open</th></tr></thead>
            <tbody>{svcs.map((s) => <tr key={s.id} className={pick?.svc === s.id ? "on" : ""}><td><a className="link" onClick={() => { setPick({ svc: s.id, stage: -1 }); setQ(""); }}>{svcLabel(s.id)}</a></td>
              {s.by.map((n, i) => <td key={i} className="n">{n ? <button type="button" className={`rcell ${heat(n, max, STAGES[i].cls === "q")}`} onClick={() => { setPick({ svc: s.id, stage: i }); setQ(""); }}>{n}</button> : <span className="rcell h0">0</span>}</td>)}
              <td className="n"><button type="button" className="rcell rtot" onClick={() => { setPick({ svc: s.id, stage: -1 }); setQ(""); }}>{s.total}</button></td></tr>)}</tbody>
            <tfoot><tr><td>Total</td>{colTotal.map((n, i) => <td key={i} className="n">{n ? <button type="button" className="rcell rtot" onClick={() => { setPick({ svc: "*", stage: i }); setQ(""); }}>{n}</button> : 0}</td>)}<td className="n">{rows.length}</td></tr></tfoot></table></div>
          <div className="note" style={{ padding: "8px 14px 12px" }}>Darker blue means more jobs. Amber means waiting on a query. Click a job type to see every job of that type, or a number for just that stage.</div>
        </div>

        {pick ? <div className="panel rpanel" id="r-detail">
          <div className="ph"><h2>{pickTitle} · {detail.length} job{detail.length === 1 ? "" : "s"}</h2>
            <input type="search" className="tasksearch" placeholder="Search a client or person…" value={q} onChange={(e) => setQ(e.target.value)} />
            <span className="sp" /><button type="button" onClick={() => jobsCsv(pickTitle.replace(/[^\w]+/g, "-").toLowerCase(), detail)}>⬇ Download Excel</button><button type="button" aria-label="Close" onClick={() => setPick(null)}>✕</button></div>
          {pick.stage < 0 && detailAll ? <div style={{ padding: "0 14px 12px" }}>
            <div className="rbar">{detailStages.map((x) => <i key={x.i} title={`${x.s.label} ${x.n}`} style={{ width: `${(x.n / detailAll) * 100}%`, background: COLORS[x.i] }} />)}</div>
            <div className="rlegend">{detailStages.map((x) => <button type="button" key={x.i} onClick={() => setPick({ ...pick, stage: x.i })}><i style={{ background: COLORS[x.i] }} />{x.s.label} {x.n}</button>)}</div></div>
            : pick.stage >= 0 ? <div style={{ padding: "0 14px 10px" }}><button type="button" className="btnlink" onClick={() => setPick({ ...pick, stage: -1 })}>Show all stages</button></div> : null}
          {detail.length ? <div style={{ overflowX: "auto" }}><table className="rtable"><thead><tr><th>Client · job</th><th>Stage</th><th>Prepared by</th><th>Reviewer</th><th className="n">Days since last update</th><th>Due</th></tr></thead>
            <tbody>{detail.map(jobRow)}</tbody></table></div> : <div className="note" style={{ padding: "0 14px 14px" }}>No jobs match.</div>}
        </div> : null}
      </> : <div className="panel rpanel">
        <div className="ph"><h2>Stuck &amp; overdue · {stuck.length} job{stuck.length === 1 ? "" : "s"}</h2>
          <select aria-label="Stuck for" value={minDays} onChange={(e) => setMinDays(Number(e.target.value))}>{[7, 14, 21, 30].map((d) => <option key={d} value={d}>No update for {d}+ days</option>)}</select>
          <span className="sp" /><button type="button" onClick={() => jobsCsv("stuck-and-overdue", stuck)}>⬇ Download Excel</button></div>
        {stuck.length ? <div style={{ overflowX: "auto" }}><table className="rtable"><thead><tr><th>Client · job</th><th>Stage</th><th>Prepared by</th><th>Reviewer</th><th className="n">Days since last update</th><th>Due</th></tr></thead>
          <tbody>{stuck.slice(0, 300).map(jobRow)}</tbody></table></div> : <div className="note" style={{ padding: "0 14px 14px" }}>Nothing stuck or overdue. 🎉</div>}
        <div className="note" style={{ padding: "8px 14px 12px" }}>Overdue jobs come first, then the longest without an update.{stuck.length > 300 ? " Showing the first 300; download for the full list." : ""}</div>
      </div>}
    </div>
  );
}
