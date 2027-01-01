import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireMaster, tempPassword } from "@/lib/auth";
import { setTeam } from "@/lib/team";
import { ENTITIES, PRACTICES, SVC } from "@/lib/domain";

type Ctx = { params: Promise<{ id: string }> };

/** Change a team member's role, title or name, or switch their access off/on. */
export async function PATCH(req: Request, { params }: Ctx) {
  const me = await requireMaster();
  if (!me) return NextResponse.json({ error: "Only the master admin can change access." }, { status: 403 });
  const { id } = await params;
  if (id === me.id) return NextResponse.json({ error: "You can't change your own master admin access." }, { status: 400 });
  const body = await req.json().catch(() => ({}));
  const update: Record<string, unknown> = {};
  if (body.role === "master" || body.role === "manager" || body.role === "staff") update.role = body.role;
  if (typeof body.title === "string") update.title = body.title.trim();
  if (typeof body.fullName === "string" && body.fullName.trim()) update.full_name = body.fullName.trim();
  if (typeof body.active === "boolean") update.active = body.active;
  if (body.reportsTo === null || body.reportsTo === "") update.reports_to = null;
  else if (typeof body.reportsTo === "string") update.reports_to = body.reportsTo;
  if (update.role === "manager" || update.role === "master") update.reports_to = null;
  if (body.managerId === null || body.managerId === "") update.manager_id = null;
  else if (typeof body.managerId === "string") { if (body.managerId === id) return NextResponse.json({ error: "Someone can't be their own manager." }, { status: 400 }); update.manager_id = body.managerId; }
  if (update.role === "master") update.manager_id = null;
  if (typeof body.canDelete === "boolean") update.can_delete = body.canDelete;
  if (typeof body.canSeeWorkload === "boolean") update.can_see_workload = body.canSeeWorkload;
  if (typeof body.canPickReviewer === "boolean") update.can_pick_reviewer = body.canPickReviewer;
  if (typeof body.canSeeMgmt === "boolean") update.can_see_mgmt_notes = body.canSeeMgmt;
  if (typeof body.signReminders === "boolean") update.gets_sign_reminders = body.signReminders;
  if (typeof body.canCreateClients === "boolean") update.can_create_clients = body.canCreateClients;
  if (typeof body.canSeeTeamTab === "boolean") update.can_see_team_tab = body.canSeeTeamTab;
  if (typeof body.canAccessTimesheet === "boolean") update.can_access_timesheet = body.canAccessTimesheet;
  if (typeof body.canSelfReview === "boolean") update.can_self_review = body.canSelfReview;
  if (typeof body.canMarkSigned === "boolean") update.can_mark_signed = body.canMarkSigned;
  if (typeof body.canSendClientQuery === "boolean") update.can_send_client_query = body.canSendClientQuery;
  if (typeof body.canSendResultEmail === "boolean") update.can_send_result_email = body.canSendResultEmail;
  if (typeof body.canAssignJobs === "boolean") update.can_assign_jobs = body.canAssignJobs;
  if (["none", "read", "send"].includes(body.clientEmailAccess)) update.client_email_access = body.clientEmailAccess;
  if (typeof body.canCreateJobs === "boolean") update.can_create_jobs = body.canCreateJobs;
  if (typeof body.canBulkJobs === "boolean") update.can_bulk_jobs = body.canBulkJobs;
  if (Array.isArray(body.jobServices)) update.job_services = body.jobServices.filter((x: unknown) => typeof x === "string" && !!SVC[x]);
  if (body.workLocation === "India" || body.workLocation === "Australia") update.work_location = body.workLocation;
  if (Array.isArray(body.clientTypes)) update.client_types = body.clientTypes.filter((x: unknown) => typeof x === "string" && ENTITIES.includes(x));
  if (Array.isArray(body.practices)) update.practices = body.practices.filter((x: unknown) => typeof x === "string" && (PRACTICES as readonly string[]).includes(x));
  if (update.role === "master") { update.gets_sign_reminders = true; update.can_delete = false; update.can_see_workload = false; }
  if (update.role === "master") { update.can_create_jobs = true; update.can_bulk_jobs = true; update.job_services = []; update.can_mark_signed = false; update.can_pick_reviewer = false; update.can_see_mgmt_notes = false; update.client_types = []; update.practices = []; update.can_create_clients = true; update.can_send_client_query = true; update.can_send_result_email = false; }
  if (update.role === "manager") update.can_pick_reviewer = false;
  if (update.role && update.role !== "manager") { update.can_see_team_tab = false; update.can_access_timesheet = false; update.can_self_review = false; }
  if (!Object.keys(update).length && !Array.isArray(body.team)) return NextResponse.json({ error: "Nothing to change." }, { status: 400 });

  const admin = createAdminClient();
  const { data: target } = await admin.from("profiles").select("role").eq("id", id).maybeSingle();
  if (!target) return NextResponse.json({ error: "That person no longer exists." }, { status: 404 });
  if (typeof update.reports_to === "string") {
    if (update.reports_to === id) return NextResponse.json({ error: "Someone can't report to themselves." }, { status: 400 });
    const { data: mgr } = await admin.from("profiles").select("role").eq("id", update.reports_to).maybeSingle();
    if (!mgr || (mgr.role !== "manager" && mgr.role !== "master")) return NextResponse.json({ error: "Choose a manager from the list." }, { status: 400 });
  }

  if (typeof update.manager_id === "string") {
    const { data: boss } = await admin.from("profiles").select("role").eq("id", update.manager_id).maybeSingle();
    if (!boss || (boss.role !== "manager" && boss.role !== "master")) return NextResponse.json({ error: "Choose a manager from the list." }, { status: 400 });
  }

  if (typeof body.active === "boolean") {
    // Banning also signs them out everywhere within the hour (token expiry).
    const { error } = await admin.auth.admin.updateUserById(id, { ban_duration: body.active ? "none" : "876000h" });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (Object.keys(update).length) {
    let { error } = await admin.from("profiles").update(update).eq("id", id);
    if (error && /work_location/.test(error.message)) {
      if (update.work_location === "Australia") return NextResponse.json({ error: "Run database-update-location-and-auto-logout.sql in Supabase first, then try again." }, { status: 500 });
      delete update.work_location;
      ({ error } = await admin.from("profiles").update(update).eq("id", id));
    }
    if (error && /can_create_jobs|can_bulk_jobs|job_services/.test(error.message)) {
      if (update.can_create_jobs === false || update.can_bulk_jobs === false || (update.job_services as string[] | undefined)?.length) return NextResponse.json({ error: "Run database-update-services-and-audit.sql in Supabase first, then try again." }, { status: 500 });
      delete update.can_create_jobs; delete update.can_bulk_jobs; delete update.job_services;
      ({ error } = await admin.from("profiles").update(update).eq("id", id));
    }
    if (error && /can_send_client_query/.test(error.message)) {
      if (update.can_send_client_query === false) return NextResponse.json({ error: "Run database-update-client-query-access.sql in Supabase first, then try again." }, { status: 500 });
      delete update.can_send_client_query;
      ({ error } = await admin.from("profiles").update(update).eq("id", id));
    }
    if (error && /client_email_access/.test(error.message)) {
      if (update.client_email_access !== "none") return NextResponse.json({ error: "Run database-update-client-mail.sql in Supabase first, then try again." }, { status: 500 });
      delete update.client_email_access;
      ({ error } = await admin.from("profiles").update(update).eq("id", id));
    }
    if (error && /can_assign_jobs/.test(error.message)) {
      if (update.can_assign_jobs) return NextResponse.json({ error: "Run database-update-assign-jobs.sql in Supabase first, then try again." }, { status: 500 });
      delete update.can_assign_jobs;
      ({ error } = await admin.from("profiles").update(update).eq("id", id));
    }
    if (error && /can_send_result_email/.test(error.message)) {
      if (update.can_send_result_email) return NextResponse.json({ error: "Run database-update-result-email-access.sql in Supabase first, then try again." }, { status: 500 });
      delete update.can_send_result_email;
      ({ error } = await admin.from("profiles").update(update).eq("id", id));
    }
    if (error && /can_mark_signed/.test(error.message)) {
      if (update.can_mark_signed) return NextResponse.json({ error: "Run database-update-mark-signed.sql in Supabase first, then try again." }, { status: 500 });
      delete update.can_mark_signed;
      ({ error } = await admin.from("profiles").update(update).eq("id", id));
    }
    if (error && /can_self_review/.test(error.message)) {
      if (update.can_self_review) return NextResponse.json({ error: "Run database-update-team-leader-review.sql in Supabase first, then try again." }, { status: 500 });
      delete update.can_self_review;
      ({ error } = await admin.from("profiles").update(update).eq("id", id));
    }
    if (error && /can_see_team_tab|can_access_timesheet/.test(error.message)) {
      if (update.can_see_team_tab || update.can_access_timesheet) return NextResponse.json({ error: "Run database-update-team-leader-access.sql in Supabase first, then try again." }, { status: 500 });
      delete update.can_see_team_tab; delete update.can_access_timesheet;
      ({ error } = await admin.from("profiles").update(update).eq("id", id));
    }
    if (error && /can_create_clients|manager_id/.test(error.message) && update.can_create_clients !== false && !update.manager_id) {
      // The client-permission database update isn't run yet: save everything else.
      delete update.can_create_clients; delete update.manager_id;
      ({ error } = await admin.from("profiles").update(update).eq("id", id));
    }
    if (error && /gets_sign_reminders/.test(error.message) && !update.gets_sign_reminders) {
      // The signing-reminder setting's database update isn't run yet: save everything else.
      delete update.gets_sign_reminders;
      ({ error } = await admin.from("profiles").update(update).eq("id", id));
    }
    if (error && /can_see_mgmt_notes|client_types|practices/.test(error.message) && !update.can_see_mgmt_notes && !(update.client_types as string[] | undefined)?.length && !(update.practices as string[] | undefined)?.length) {
      // A database update for these permissions isn't run yet: save everything else.
      delete update.can_see_mgmt_notes; delete update.client_types; delete update.practices;
      ({ error } = await admin.from("profiles").update(update).eq("id", id));
    }
    if (error) return NextResponse.json({ error: /can_see_workload|can_pick_reviewer|can_see_mgmt_notes|client_types|practices|gets_sign_reminders|can_create_clients|manager_id/.test(error.message) ? "Run database-update-client-permissions.sql in Supabase first." : error.message }, { status: 500 });
  }
  const role = (update.role as string | undefined) ?? target.role;
  if (role === "manager" && Array.isArray(body.team)) {
    const err = await setTeam(admin, id, body.team);
    if (err) return NextResponse.json({ error: err }, { status: 500 });
  } else if (role !== "manager" && target.role === "manager") {
    // No longer a team leader: their staff are left unallocated.
    await admin.from("profiles").update({ reports_to: null }).eq("reports_to", id);
  }
  return NextResponse.json({ ok: true });
}

/** Reset someone's password to a new temporary one. */
export async function POST(_req: Request, { params }: Ctx) {
  const me = await requireMaster();
  if (!me) return NextResponse.json({ error: "Only the master admin can reset passwords." }, { status: 403 });
  const { id } = await params;
  if (id === me.id) return NextResponse.json({ error: "Change your own password from your account menu." }, { status: 400 });
  const admin = createAdminClient();
  const password = tempPassword();
  const { error } = await admin.auth.admin.updateUserById(id, { password });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  await admin.from("profiles").update({ must_change_password: true }).eq("id", id);
  return NextResponse.json({ ok: true, tempPassword: password });
}
