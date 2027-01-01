import { NextResponse } from "next/server";
import { currentProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { boxOf, fetchSource, isPrivate, scanClientMail, sendFrom, splitAddrs } from "@/lib/clientMail";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const MIN_GAP_MS = 110 * 1000;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
type MailRow = { id: string; mailbox: string; folder: "inbox" | "sent"; uid: number; message_id: string | null; from_addr: string; to_addr: string[]; subject: string; counterpart: string[]; client_id: string | null; state: string };

/** One email the caller may see (the database decides, with the caller's own sign-in). */
async function visible(id: string): Promise<MailRow | null> {
  const sb = await createClient();
  const { data } = await sb.from("client_mail").select("id, mailbox, folder, uid, message_id, from_addr, to_addr, subject, counterpart, client_id, state").eq("id", id).maybeSingle();
  return (data as MailRow | null) ?? null;
}

export async function GET(req: Request) {
  const me = await currentProfile();
  if (!me) return bad("Sign in first.", 401);
  const u = new URL(req.url);
  const row = await visible(String(u.searchParams.get("id") ?? ""));
  if (!row) return bad("You can't see that email.", 404);
  const b = boxOf(row.mailbox);
  if (!b) return bad(`The mailbox ${row.mailbox} isn't connected any more.`, 404);
  try {
    const src = await fetchSource(b, row.folder, Number(row.uid));
    if (!src) return bad("That email couldn't be found. It may have been moved or deleted in the mailbox.", 404);
    const { simpleParser } = await import("mailparser");
    const p = await simpleParser(src);
    const atts = p.attachments.filter((x) => x.contentDisposition !== "inline" || !x.cid);
    if (u.searchParams.get("a") === "att") {
      const f = atts[Number(u.searchParams.get("i"))];
      if (!f) return bad("That attachment couldn't be found.", 404);
      const name = (f.filename || "attachment").replace(/[\r\n"]/g, "");
      return new NextResponse(new Uint8Array(f.content), { headers: { "content-type": f.contentType || "application/octet-stream", "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}` } });
    }
    let html = typeof p.html === "string" ? p.html : "";
    for (const x of p.attachments) if (x.cid && html.includes(`cid:${x.cid}`)) html = html.split(`cid:${x.cid}`).join(`data:${x.contentType};base64,${x.content.toString("base64")}`);
    const refs = Array.isArray(p.references) ? p.references : p.references ? [p.references] : [];
    return NextResponse.json({ html: html.slice(0, 1_500_000), text: (p.text ?? "").slice(0, 200_000), references: refs,
      attachments: atts.map((x, i) => ({ i, name: x.filename || `attachment-${i + 1}`, size: x.size })) });
  } catch (e) { return bad((e as Error).message, 502); }
}

export async function POST(req: Request) {
  const me = await currentProfile();
  if (!me) return bad("Sign in first.", 401);
  const b = await req.json().catch(() => ({})) as Record<string, unknown>;
  const a = String(b.a ?? "");
  const admin = createAdminClient();
  const master = me.role === "master";

  if (a === "sync") {
    // Anyone's open portal asks every minute or so; the mailboxes are read at most once every 2 minutes.
    const { data: st, error } = await admin.from("client_mail_sync").select("last_run").eq("mailbox", "*").eq("folder", "run").maybeSingle();
    if (error) return NextResponse.json({ off: true });
    if (st?.last_run && Date.now() - Date.parse(st.last_run) < MIN_GAP_MS) return NextResponse.json({ skipped: true });
    await admin.from("client_mail_sync").upsert({ mailbox: "*", folder: "run", last_run: new Date().toISOString() });
    return NextResponse.json(await scanClientMail(admin));
  }

  if (a === "reply") {
    const access = (me as { client_email_access?: string }).client_email_access;
    if (!master && access !== "send") return bad("You can read client emails but not send them. Ask a master admin to give you \"Read and send\" in Team.", 403);
    const row = await visible(String(b.id ?? ""));
    if (!row || !row.client_id) return bad("You can't see that email.", 404);
    const box = boxOf(row.mailbox);
    if (!box) return bad(`The mailbox ${row.mailbox} isn't connected any more.`, 404);
    const to = splitAddrs(String(b.to ?? "")); const cc = splitAddrs(String(b.cc ?? ""));
    if (!to.length) return bad("Add who it's to.");
    const text = String(b.body ?? "").slice(0, 50_000);
    if (!text.trim()) return bad("Write the message.");
    const quote = String(b.quote ?? "").slice(0, 100_000);
    const subject = String(b.subject ?? "").slice(0, 300) || (/^re:/i.test(row.subject) ? row.subject : `Re: ${row.subject}`);
    const html = `<div style="font-family:Calibri,Arial,sans-serif;font-size:12pt">${esc(text).replace(/\n/g, "<br>")}</div>${quote ? `<br><blockquote style="margin:0 0 0 8px;border-left:2px solid #ccc;padding-left:8px;color:#555">${esc(quote).replace(/\n/g, "<br>")}</blockquote>` : ""}`;
    const refs = [...(Array.isArray(b.references) ? (b.references as string[]) : []), row.message_id].filter(Boolean).slice(-10).join(" ");
    try {
      await sendFrom(box, { to, cc, subject, html, text: quote ? `${text}\n\n${quote.split("\n").map((l) => `> ${l}`).join("\n")}` : text, inReplyTo: row.message_id ?? undefined, references: refs || undefined });
    } catch (e) { return bad(`Email not sent: ${(e as Error).message}`, 502); }
    return NextResponse.json({ ok: true });
  }

  if (!master) return bad("Only master admins can do that.", 403);

  if (a === "private") {
    const { error } = await admin.from("client_mail").update({ private: !!b.on }).eq("id", String(b.id ?? ""));
    return error ? bad(error.message, 500) : NextResponse.json({ ok: true });
  }
  if (a === "link" || a === "hide") {
    const { data: row } = await admin.from("client_mail").select("id, counterpart").eq("id", String(b.id ?? "")).maybeSingle();
    if (!row) return bad("That email couldn't be found.", 404);
    const client = a === "link" ? String(b.client ?? "") : null;
    if (a === "link" && !client) return bad("Choose a client.");
    const { error } = await admin.from("client_mail").update(a === "link" ? { client_id: client, state: "matched" } : { state: "hidden" }).eq("id", row.id);
    if (error) return bad(error.message, 500);
    let more = 0;
    const addr = String(b.address ?? (row.counterpart as string[])[0] ?? "").toLowerCase();
    if (b.remember && addr) {
      await admin.from("client_mail_addresses").upsert({ address: addr, client_id: client, ignore: a === "hide", created_by: me.id });
      const { data } = await admin.from("client_mail").update(a === "link" ? { client_id: client, state: "matched" } : { state: "hidden" })
        .eq("state", "unmatched").contains("counterpart", [addr]).select("id");
      more = data?.length ?? 0;
    }
    return NextResponse.json({ ok: true, more });
  }
  if (a === "rule-add") {
    const kind = String(b.kind ?? ""); const value = String(b.value ?? "").trim().toLowerCase().slice(0, 200);
    if (!["sender", "subject", "mailbox"].includes(kind) || !value) return bad("Enter a sender, word or mailbox.");
    const { error } = await admin.from("client_mail_rules").upsert({ kind, value }, { onConflict: "kind,value", ignoreDuplicates: true });
    if (error) return bad(error.message, 500);
    // Apply it to emails already filed.
    const rule = [{ kind, value }];
    const { data } = await admin.from("client_mail").select("id, mailbox, from_addr, subject").eq("private", false).limit(5000);
    const hit = ((data ?? []) as { id: string; mailbox: string; from_addr: string; subject: string }[]).filter((r) => isPrivate(rule, r.mailbox, r.from_addr, r.subject)).map((r) => r.id);
    for (let i = 0; i < hit.length; i += 200) await admin.from("client_mail").update({ private: true }).in("id", hit.slice(i, i + 200));
    return NextResponse.json({ ok: true, more: hit.length });
  }
  if (a === "rule-del") {
    const { data: gone } = await admin.from("client_mail_rules").select("kind, value").eq("id", String(b.id ?? "")).maybeSingle();
    const { error } = await admin.from("client_mail_rules").delete().eq("id", String(b.id ?? ""));
    if (error) return bad(error.message, 500);
    // Emails that were private only because of this rule go back to the team.
    if (gone) {
      const { data: left } = await admin.from("client_mail_rules").select("kind, value");
      const { data } = await admin.from("client_mail").select("id, mailbox, from_addr, subject").eq("private", true).limit(5000);
      const back = ((data ?? []) as { id: string; mailbox: string; from_addr: string; subject: string }[])
        .filter((r) => isPrivate([gone], r.mailbox, r.from_addr, r.subject) && !isPrivate((left ?? []) as { kind: string; value: string }[], r.mailbox, r.from_addr, r.subject)).map((r) => r.id);
      for (let i = 0; i < back.length; i += 200) await admin.from("client_mail").update({ private: false }).in("id", back.slice(i, i + 200));
    }
    return NextResponse.json({ ok: true });
  }
  return bad("Unknown request.");
}
