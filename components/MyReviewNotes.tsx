"use client";
import { useEffect, useState } from "react";
import type { createClient } from "@/lib/supabase/client";
import type { Job } from "@/lib/types";
import { svcLabel } from "@/lib/domain";

type SB = ReturnType<typeof createClient>;
export interface MyNote { id: string; job_id: string; severity: string; category: string; body: string; status: string; created_at: string; fixed_by: string | null; author_id: string | null }

const day = (s: string) => new Date(s).toLocaleDateString("en-AU", { day: "numeric", month: "short" });
const STATUS: Record<string, [string, string]> = { open: ["Open", "danger"], fixed: ["Fixed, to check", "warn"], cleared: ["Cleared", "ok"] };

/** Every review note raised against me this year, newest first. Click a row to open the job. */
export function MyReviewNotes({ supabase, notes, personName, clientLine, onOpen, onClose }: {
  supabase: SB; notes: MyNote[]; personName: (id: string | null) => string; clientLine: (j: Job) => [string, string]; onOpen: (j: Job) => void; onClose: () => void;
}) {
  const [jobs, setJobs] = useState<Map<string, Job>>(new Map());
  useEffect(() => {
    const ids = [...new Set(notes.map((n) => n.job_id))];
    if (!ids.length) return;
    (async () => {
      const out = new Map<string, Job>();
      for (let i = 0; i < ids.length; i += 200) {
        const { data } = await supabase.from("jobs").select("*").in("id", ids.slice(i, i + 200));
        ((data as Job[] | null) ?? []).forEach((j) => out.set(j.id, j));
      }
      setJobs(out);
    })();
  }, [supabase, notes]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const types = Object.entries(notes.reduce<Record<string, number>>((t, n) => ({ ...t, [n.category]: (t[n.category] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);
  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal wide myrn" role="dialog" aria-modal="true" aria-labelledby="myrn-title">
        <header><h2 id="myrn-title">My review notes · this year ({notes.length})</h2><button type="button" className="link" onClick={onClose}>Close</button></header>
        <div className="myrnbody">
          {notes.length ? <p className="note" style={{ margin: "0 0 8px" }}>Click a row to open the job. {types.map(([c, n]) => `${c} ×${n}`).join(" · ")}</p> : <p className="note">No review notes this year.</p>}
          {notes.length ? <table className="myrntable"><thead><tr><th>Date</th><th>Job</th><th>Mistake</th><th>Type</th><th>Status</th></tr></thead><tbody>
            {notes.map((n) => { const j = jobs.get(n.job_id); const [lbl, cls] = STATUS[n.status] ?? [n.status, ""]; const byReviewer = n.status === "cleared" && n.fixed_by && n.fixed_by === n.author_id;
              return <tr key={n.id} className={j ? "click" : undefined} onClick={() => { if (j) onOpen(j); }}>
                <td>{day(n.created_at)}</td>
                <td>{j ? <><strong>{clientLine(j)[0]}</strong><div className="note">{svcLabel(j.service)} {j.period}</div></> : <span className="note">…</span>}</td>
                <td>{n.body}<div className="note">From {personName(n.author_id) || "reviewer"}</div></td>
                <td><span className={`pill ${n.severity === "major" ? "danger" : "warn"}`}>{n.severity === "major" ? "Major" : "Minor"}</span> {n.category}</td>
                <td><span className={`pill ${cls}`}>{lbl}{byReviewer ? " · fixed by reviewer" : ""}</span></td></tr>; })}
          </tbody></table> : null}
        </div>
      </div>
    </div>
  );
}
