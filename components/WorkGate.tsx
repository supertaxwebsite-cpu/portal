"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { createClient } from "@/lib/supabase/client";
import type { JobTimer } from "@/lib/types";

type SB = ReturnType<typeof createClient>;
interface Shift { id: string; clock_in: string }

/** Minutes a logged-in staff member can go without a job running before the "sitting idle" message. */
export const IDLE_WORK_MIN = 10;
const IDLE_MS = IDLE_WORK_MIN * 60 * 1000;
const STOP_KEY = "pd-last-job-stop";
const readStop = () => { try { return Number(localStorage.getItem(STOP_KEY)) || 0; } catch { return 0; } };
const ACK_KEY = "pd-missed-logout-ack-";
const readAck = (d: string) => { try { return !!localStorage.getItem(ACK_KEY + d); } catch { return false; } };
const writeAck = (d: string) => { try { localStorage.setItem(ACK_KEY + d, "1"); } catch { /* storage blocked */ } };
const writeStop = (t: number) => { try { localStorage.setItem(STOP_KEY, String(t)); } catch { /* storage blocked */ } };

/** For staff only:
 *  - until they Log in (Timesheet) — staff and team leaders —, the portal shows only a Log in screen (the Timesheet page stays open);
 *  - once logged in, if no job is running for 10 minutes, a message asks them to start their assigned work. */
export default function WorkGate({ supabase, meId, isStaff, gate = isStaff, running, onTimesheet, onMyJobs, say, children }: {
  supabase: SB; meId: string; isStaff: boolean;
  /** Show only the Log in screen until this person logs in for work (staff and team leaders). */
  gate?: boolean; running: JobTimer | null; onTimesheet: boolean;
  onMyJobs: () => void; say: (m: string, err?: boolean) => void; children: React.ReactNode;
}) {
  const [shift, setShift] = useState<Shift | null | undefined>(undefined); // undefined = not known yet
  const [busy, setBusy] = useState(false);
  const [idle, setIdle] = useState(false);
  const snoozed = useRef(0);
  // A day closed automatically at midnight under the hours, with no reason yet: asked before work starts.
  const [short, setShort] = useState<{ work_date: string; hours: number; need: number } | null>(null);
  const [sk, setSk] = useState<"early" | "half_day">("early");
  const [sr, setSr] = useState("");
  // The last day closed automatically at midnight (forgot to log out), until they acknowledge it.
  const [missed, setMissed] = useState<string | null>(null);
  const wasRunning = useRef<boolean | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("attendance").select("id, clock_in").eq("user_id", meId).is("clock_out", null).order("clock_in", { ascending: false }).limit(1);
    if (error) { setShift(undefined); return; } // can't tell: don't lock anyone out
    setShift(((data as Shift[] | null) ?? [])[0] ?? null);
    const ac = await supabase.from("attendance").select("work_date").eq("user_id", meId).eq("auto_closed", true).gte("work_date", "2026-12-22").order("work_date", { ascending: false }).limit(1);
    const md = ((ac.data as { work_date: string }[] | null) ?? [])[0]?.work_date ?? null;
    setMissed(md && Date.now() - Date.parse(`${md}T00:00:00`) < 7 * 86400000 && !readAck(md) ? md : null);
    const sd = await supabase.rpc("my_short_day");
    setShort(sd.error ? null : (((sd.data as { work_date: string; hours: number; need: number }[] | null) ?? [])[0] ?? null));
  }, [supabase, meId]);

  useEffect(() => {
    if (!isStaff && !gate) return;
    load();
    const ch = supabase.channel(`my-shift-${meId}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "attendance", filter: `user_id=eq.${meId}` }, () => load())
      .subscribe();
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    return () => { window.removeEventListener("focus", onFocus); supabase.removeChannel(ch); };
  }, [supabase, meId, isStaff, gate, load]);

  // Remember when the last job was stopped (kept across page reloads).
  useEffect(() => {
    const now = !!running;
    if (wasRunning.current === true && !now) writeStop(Date.now());
    if (now) { setIdle(false); writeStop(Date.now()); }
    wasRunning.current = now;
  }, [running]);

  useEffect(() => {
    if (!isStaff || !shift || running) { setIdle(false); return; }
    const check = () => {
      const since = Math.max(Date.parse(shift.clock_in), readStop(), snoozed.current);
      if (Date.now() - since >= IDLE_MS) setIdle(true);
    };
    check();
    const t = setInterval(check, 30000);
    return () => clearInterval(t);
  }, [isStaff, shift, running]);

  async function logIn() {
    setBusy(true);
    const { error } = await supabase.rpc("clock_in");
    setBusy(false);
    if (error) { say(`That didn't work: ${error.message}`, true); return; }
    writeStop(Date.now()); // the idle count starts from logging in
    say("Logged in. Have a good day!");
    await load();
  }

  async function giveReason() {
    if (!short) return;
    if (!sr.trim()) { say("Say why you left early", true); return; }
    setBusy(true);
    const { error } = await supabase.from("early_logouts").upsert({ user_id: meId, work_date: short.work_date, kind: sk, reason: sr.trim().slice(0, 500), hours: Number(Number(short.hours).toFixed(2)) });
    setBusy(false);
    if (error) { say(`Not saved: ${error.message}`, true); return; }
    say("Thanks, the reason is saved");
    setSr(""); await load();
  }

  if (gate && short && !onTimesheet) {
    const h = Number(short.hours); const hh = Math.floor(h); const mm = Math.round((h - hh) * 60);
    const day = new Date(`${short.work_date}T00:00:00`).toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "short" });
    return (
      <div className="panel workgate redalert">
        <div className="wg-icon" aria-hidden>⚠️</div>
        <h2>🔴 You didn&apos;t log out on {day}</h2>
        <p>Your day was closed automatically at midnight with <b>{hh}h {String(mm).padStart(2, "0")}m</b> on the timesheet, under the {Number(short.need)} hours. Tell us why before you start work. Your team leader can see this.</p>
        <div className="row" style={{ justifyContent: "center", gap: 16, margin: "6px 0 10px" }}>
          <label className="row" style={{ gap: 6 }}><input type="radio" name="sd-kind" checked={sk === "early"} onChange={() => setSk("early")} /> Early leaving</label>
          <label className="row" style={{ gap: 6 }}><input type="radio" name="sd-kind" checked={sk === "half_day"} onChange={() => setSk("half_day")} /> Half day</label>
        </div>
        <textarea aria-label="Reason" placeholder="Reason, e.g. doctor's appointment, left at 3 pm" value={sr} onChange={(e) => setSr(e.target.value)} style={{ width: "100%", maxWidth: 460, minHeight: 70 }} />
        <div style={{ marginTop: 10 }}><button type="button" className="primary big" style={{ width: "auto" }} disabled={busy || !sr.trim()} onClick={giveReason}>{busy ? "Saving…" : "Save the reason"}</button></div>
        <p className="note">Next time, use Log out on the Timesheet page. Under 8 hours, choose Early leaving or Half day there.</p>
      </div>
    );
  }

  // Forgot to log out, but the timesheet had the hours (or the reason is already given): acknowledge only.
  if (gate && missed && !onTimesheet) {
    const day = new Date(`${missed}T00:00:00`).toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "short" });
    return (
      <div className="panel workgate redalert">
        <div className="wg-icon" aria-hidden>⚠️</div>
        <h2>🔴 You didn&apos;t log out on {day}</h2>
        <p>Your day was closed automatically at midnight, so your log-out time is missing. Your team leader can see this as <b>Auto logged out</b>.</p>
        <p>At the end of each day, go to the Timesheet page and press <b>Log out for the day</b>.</p>
        <button type="button" className="primary big" style={{ width: "auto" }} onClick={() => { writeAck(missed); setMissed(null); }}>OK, I understand</button>
      </div>
    );
  }

  if (gate && shift === null && !onTimesheet) {
    return (
      <div className="panel workgate">
        <div className="wg-icon" aria-hidden>🕘</div>
        <h2>Log in to start work</h2>
        <p>You haven&apos;t logged in for work today. Log in first, then your jobs, clients and payroll open up.</p>
        <button type="button" className="primary big" style={{ width: "auto" }} disabled={busy} onClick={logIn}>{busy ? "Logging in…" : "Log in"}</button>
        <p className="note">Your log-in time goes on your attendance. You log out from the Timesheet page at the end of the day.</p>
      </div>
    );
  }

  return <>
    {children}
    {idle ? (
      <div className="overlay" role="alertdialog" aria-labelledby="idle-h">
        <div className="modal idlebox">
          <div className="body" style={{ display: "block", textAlign: "center", padding: "26px 22px" }}>
            <div className="wg-icon" aria-hidden>⏳</div>
            <h2 id="idle-h" style={{ margin: "6px 0 8px" }}>You are sitting idle</h2>
            <p style={{ margin: "0 0 18px" }}>No job has been running for {IDLE_WORK_MIN} minutes or more. Please start the work on your assigned job.</p>
            <div className="row" style={{ justifyContent: "center" }}>
              <button type="button" className="primary" onClick={() => { snoozed.current = Date.now(); setIdle(false); onMyJobs(); }}>Go to my jobs</button>
              <button type="button" onClick={() => { snoozed.current = Date.now(); setIdle(false); }}>Remind me in {IDLE_WORK_MIN} min</button>
            </div>
          </div>
        </div>
      </div>
    ) : null}
  </>;
}
