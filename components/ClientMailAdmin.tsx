"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Client } from "@/lib/types";
import { mailWhen, type CMail } from "./ClientEmails";

interface Rule { id: string; kind: "sender" | "subject" | "mailbox"; value: string }

/** Master admins: emails that matched no client (or more than one), and the always-private rules. */
export default function ClientMailAdmin({ supabase, clients, mailboxes, say }: {
  supabase: SupabaseClient; clients: Client[]; mailboxes: string[]; say: (m: string, e?: boolean) => void;
}) {
  const [tab, setTab] = useState<"" | "unmatched" | "private">("");
  const [rows, setRows] = useState<CMail[] | null>(null);
  const [rules, setRules] = useState<Rule[]>([]);
  const [missing, setMissing] = useState(false);
  const [pick, setPick] = useState<Record<string, string>>({});
  const [remember, setRemember] = useState<Record<string, boolean>>({});
  const [add, setAdd] = useState<{ sender: string; subject: string }>({ sender: "", subject: "" });
  const [busy, setBusy] = useState(false);
  const active = useMemo(() => clients.filter((c) => c.active !== false).sort((a, b) => a.name.localeCompare(b.name)), [clients]);
  // Clients whose email field has this address (to suggest when several clients share it).
  const sharing = (a: string) => active.filter((c) => (c.email ?? "").toLowerCase().split(/[,;\s]+/).includes(a));

  const load = useCallback(async () => {
    const [u, r] = await Promise.all([
      supabase.from("client_mail").select("*").eq("state", "unmatched").order("sent_at", { ascending: false }).limit(200),
      supabase.from("client_mail_rules").select("id, kind, value").order("created_at"),
    ]);
    if (u.error) { setMissing(true); return; }
    setRows((u.data as CMail[] | null) ?? []); setRules((r.data as Rule[] | null) ?? []);
  }, [supabase]);
  useEffect(() => { load(); }, [load]);

  async function post(body: Record<string, unknown>) {
    setBusy(true);
    const r = await fetch("/api/client-mail", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { say(d.error ?? "That didn't work. Try again.", true); return null; }
    await load(); return d as { more?: number };
  }

  if (missing) return <div className="panel signbar"><b>📇 Client emails</b><span className="mtag warn">Run database-update-client-mail.sql in Supabase to switch it on</span></div>;
  const n = rows?.length ?? 0;
  const rem = (id: string) => remember[id] !== false;
  return (
    <div className="panel cmadmin">
      <div className="signbar" style={{ margin: 0, border: 0 }}>
        <b>📇 Client emails</b>
        <span className="note">Emails with a client&apos;s address show on that client&apos;s page.</span>
        <button type="button" className={`mtag ${n ? "warn" : "ok"}`} onClick={() => setTab(tab === "unmatched" ? "" : "unmatched")}>{n ? `⚠ ${n} not matched` : "✅ All matched"}</button>
        <button type="button" className="mtag box" onClick={() => setTab(tab === "private" ? "" : "private")}>🔒 Private emails ({rules.length} rule{rules.length === 1 ? "" : "s"})</button>
      </div>
      {tab === "unmatched" ? <div className="cmsec">
        <p className="note">From addresses that don&apos;t belong to exactly one client. Link one once and later emails from that address go to the client on their own. Only master admins see this list.</p>
        {!n ? <div className="empty">Nothing waiting.</div> : <ul className="cmlist">{rows!.map((m) => {
          const addr = m.counterpart[0] ?? ""; const sh = sharing(addr);
          return <li key={m.id}><div className="cmrow static">
            <span className="ico">{m.folder === "inbox" ? "📥" : "📤"}</span>
            <span className="main"><b>{m.subject || "(no subject)"}</b><small>{m.folder === "inbox" ? <>From {m.from_name ? <b>{m.from_name}</b> : null} &lt;{m.from_addr}&gt; → {m.mailbox}</> : <>From {m.mailbox} → {m.counterpart.join(", ")}</>} · {mailWhen(m.sent_at)}</small>
              {sh.length > 1 ? <small className="latetxt">This address is on {sh.length} clients: {sh.map((c) => c.name).join(", ")}. Pick the one this email is about.</small> : null}</span>
            <span className="side cmact">
              <select aria-label="Client" value={pick[m.id] ?? (sh.length === 1 ? sh[0].id : "")} onChange={(e) => setPick({ ...pick, [m.id]: e.target.value })}>
                <option value="">Choose client…</option>
                {sh.length > 1 ? <optgroup label="Clients with this address">{sh.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup> : null}
                <optgroup label="All clients">{active.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
              </select>
              <button type="button" className="primary" disabled={busy || !(pick[m.id] ?? (sh.length === 1 ? sh[0].id : ""))} onClick={async () => {
                const client = pick[m.id] ?? sh[0]?.id; const d = await post({ a: "link", id: m.id, client, address: addr, remember: rem(m.id) && sh.length <= 1 });
                if (d) say(`Linked to ${clients.find((c) => c.id === client)?.name ?? "the client"}${d.more ? `, with ${d.more} more email${d.more === 1 ? "" : "s"} from ${addr}` : ""}`);
              }}>✓ Link</button>
              <button type="button" disabled={busy} onClick={async () => { const d = await post({ a: "hide", id: m.id, address: addr, remember: rem(m.id) }); if (d) say(`Hidden${d.more ? `, with ${d.more} more from ${addr}` : ""}`); }}>Not a client (hide)</button>
              <label className="note" title={sh.length > 1 ? "Shared addresses are linked one email at a time" : ""}><input type="checkbox" disabled={sh.length > 1} checked={rem(m.id) && sh.length <= 1} onChange={(e) => setRemember({ ...remember, [m.id]: e.target.checked })} /> Remember {addr}</label>
            </span></div></li>;
        })}</ul>}
      </div> : null}
      {tab === "private" ? <div className="cmsec">
        <p className="note">Emails that match are never shown to the team, even on a client&apos;s page. Master admins still see them, marked 🔒. You can also make one email private with the 🔒 button on it.</p>
        {([["sender", "1. Always private: these senders", "e.g. someone@gmail.com or *@ato.gov.au"], ["subject", "2. Always private: these words in the subject", "e.g. Fee"]] as const).map(([k, h, ph]) => <div key={k} className="cmrule">
          <b>{h}</b>
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>{rules.filter((r) => r.kind === k).map((r) => <span key={r.id} className="mtag box">{r.value} <button type="button" className="link" aria-label={`Remove ${r.value}`} onClick={() => post({ a: "rule-del", id: r.id })}>✕</button></span>)}
            <form className="row" style={{ gap: 6 }} onSubmit={async (e) => { e.preventDefault(); const v = add[k].trim(); if (!v) return; const d = await post({ a: "rule-add", kind: k, value: v }); if (d) { setAdd({ ...add, [k]: "" }); say(`Added${d.more ? `; ${d.more} email${d.more === 1 ? "" : "s"} made private` : ""}`); } }}>
              <input type="text" placeholder={ph} value={add[k]} onChange={(e) => setAdd({ ...add, [k]: e.target.value })} /><button type="submit" disabled={busy}>+ Add</button></form></div>
        </div>)}
        <div className="cmrule"><b>3. Private mailboxes</b><span className="note">Nothing from a ticked mailbox is ever shown to the team.</span>
          {mailboxes.map((mb) => { const r = rules.find((x) => x.kind === "mailbox" && x.value === mb);
            return <label key={mb} className="row" style={{ gap: 8 }}><input type="checkbox" disabled={busy} checked={!!r} onChange={() => post(r ? { a: "rule-del", id: r.id } : { a: "rule-add", kind: "mailbox", value: mb })} /> {mb} is private</label>; })}
        </div>
      </div> : null}
    </div>
  );
}
