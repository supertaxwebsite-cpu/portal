"use client";
import type { ReactNode } from "react";
import type { Job } from "@/lib/types";
import { daysFrom, fmtDate } from "@/lib/domain";
import { payStage } from "./Payroll";

const at = (s?: string | null) => (s ? new Date(s).toLocaleString("en-AU", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "");
const STAGE = ["Processing", "Super to confirm", "STP to lodge", "Finished"];

/** Pay runs as cards: number, client, who prepares and signs off, pay day, the three steps, and the actions. */
export default function PayCards({ rows, start = 0, clientName, personName, onOpen, actions, runningId }: {
  rows: Job[]; start?: number; clientName: (id: string) => string; personName: (id: string | null) => string;
  onOpen: (j: Job) => void; actions: (j: Job) => ReactNode; runningId?: string | null;
}) {
  return (
    <ul className="paylist">{rows.map((j, i) => {
      const st = payStage(j);
      const d = j.due_date ? daysFrom(j.due_date) : null;
      return (
        <li key={j.id} className={`payrow st${st}${runningId === j.id ? " running" : ""}`}>
          <span className="num">{start + i + 1}</span>
          <div className="paymain">
            <div className="t"><button type="button" className="link" onClick={() => onOpen(j)}>{clientName(j.client_id)}</button></div>
            <div className="s">{j.period} · Prepared by {personName(j.assignee_id) || "nobody yet"}{j.reviewer_id ? ` · Sign-off ${personName(j.reviewer_id)}` : ""}</div>
            <div className="duerow">{j.due_date ? <span className={`duechip ${d !== null && d < 0 && st < 3 ? "over" : d === 0 && st < 3 ? "soon" : ""}`}><b>Pay day {fmtDate(j.due_date)}</b>{st < 3 && d !== null ? <span>{d < 0 ? `${-d} day${d === -1 ? "" : "s"} overdue` : d === 0 ? "today" : `in ${d} day${d === 1 ? "" : "s"}`}</span> : null}</span> : <span className="duechip none">No pay day set</span>}</div>
          </div>
          <ol className="paysteps" aria-label={`Stage: ${STAGE[st]}`}>
            <li className={st >= 1 ? "done" : "now"}><i>{st >= 1 ? "✓" : "1"}</i><span>Processed</span></li>
            <li className={st >= 2 ? "done" : st === 1 ? "now" : ""} title={j.super_done_at ? `Confirmed by ${personName(j.super_done_by ?? null)}, ${at(j.super_done_at)}` : undefined}><i>{st >= 2 ? "✓" : "2"}</i><span>Super paid</span></li>
            <li className={st >= 3 ? "done" : st === 2 ? "now" : ""} title={j.stp_done_at ? `Lodged by ${personName(j.stp_done_by ?? null)}, ${at(j.stp_done_at)}` : undefined}><i>{st >= 3 ? "✓" : "3"}</i><span>STP lodged</span></li>
          </ol>
          <div className="row payact">
            {st === 3 ? <span className="note okline">✓ {j.stp_done_at ? `STP lodged by ${personName(j.stp_done_by ?? null)}, ${at(j.stp_done_at)}` : `Lodged ${j.lodged_on ? fmtDate(j.lodged_on) : ""}`}</span> : actions(j)}
          </div>
        </li>);
    })}</ul>
  );
}
