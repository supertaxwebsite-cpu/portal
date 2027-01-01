export type Role = "master" | "manager" | "staff";

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  title: string;
  role: Role;
  active: boolean;
  must_change_password: boolean;
  reports_to?: string | null;
  can_delete?: boolean;
  can_see_workload?: boolean;
  /** Staff only: may choose the reviewer (anyone, including themselves) on their own jobs. */
  can_pick_reviewer?: boolean;
  /** Staff: can give jobs to any team member (Assign button). */
  can_assign_jobs?: boolean;
  client_email_access?: "none" | "read" | "send";
  gets_sign_reminders?: boolean;
  /** Staff only: may add new clients (default yes). Limited to their practices if they have any. */
  can_create_clients?: boolean;
  /** Who they report to above their team leader (a team leader or master admin). */
  manager_id?: string | null;
  /** Team leaders: may open the Team tab / see their team's timesheets (master admins always can). */
  can_see_team_tab?: boolean;
  can_access_timesheet?: boolean;
  can_self_review?: boolean;
  /** May mark any job Sent for signing as Client signed (Ready to lodge). */
  can_mark_signed?: boolean;
  /** Staff only: may ask the client (client query, Email client). Default true. */
  can_send_client_query?: boolean;
  /** May send the "Send result to client" email after Lodge (master admins always may). */
  can_send_result_email?: boolean;
  /** May create jobs (New job). Default true. */
  can_create_jobs?: boolean;
  /** May create jobs for many clients at once (Create jobs for a period). Default true. */
  can_bulk_jobs?: boolean;
  /** Services they may create jobs for. Empty: every service. */
  job_services?: string[] | null;
  /** "India" or "Australia": sets office hours, late time and the midnight log-out. */
  work_location?: string | null;
  can_see_mgmt_notes?: boolean;
  client_types?: string[];
  /** Staff only: practices whose clients they can see. Empty = every practice. */
  practices?: string[];
  created_at: string;
}

/** Names-only view of everyone, for showing who a job is assigned to. */
export interface Person {
  id: string;
  full_name: string;
  title: string;
  active: boolean;
}

export interface Client {
  /** false: the client has left. Kept with its history, hidden from the list and from new work. */
  active?: boolean;
  inactive_since?: string | null;
  id: string;
  name: string;
  /** Which practice the client belongs to (Supertax, Titantax, Workpaper, Monarch Accounting). */
  practice?: string | null;
  entity: string;
  abn: string;
  contact: string;
  email: string;
  phone: string;
  address?: string | null;
  /** Occupation (individuals) or nature of business / industry (everyone else). */
  industry?: string | null;
  /** Link to the client's Dropbox folder (pasted from Dropbox: Copy link). */
  dropbox_url?: string | null;
  /** The client's folder inside the team Dropbox, e.g. Team - Bookkeeping\02 BAS Sole Trader\Jasbir Singh. */
  dropbox_path?: string | null;
  manager_id: string | null;
  services: string[];
  bas_freq: "quarterly" | "monthly" | "annual";
  payroll_freq?: "" | "weekly" | "fortnightly" | "monthly";
  payroll_anchor?: string | null;
  payroll_assignee?: string | null;
  bas_assignee?: string | null;
  notes: string;
  updated_at: string;
  updated_by: string | null;
}

export interface AuditQuery { id: string; body: string; at: string; by: string | null; done_at?: string | null }
export interface Job {
  id: string;
  client_id: string;
  service: string;
  period: string;
  due_date: string | null;
  assignee_id: string | null;
  reviewer_id: string | null;
  status: StatusId;
  priority: "normal" | "high";
  notes: string;
  lodged_on: string | null;
  query_from?: string | null;
  super_done_at?: string | null;
  /** SMSF: queries from the auditor. */
  audit_queries?: AuditQuery[] | null;
  super_done_by?: string | null;
  stp_done_at?: string | null;
  stp_done_by?: string | null;
  sign_sent_at?: string | null;
  sign_reminded_at?: string | null;
  /** false: nothing for the client to sign, so approving the job completes it. */
  needs_signature?: boolean;
  sign_owner?: string | null;
  updated_at: string;
  updated_by: string | null;
}

export type StatusId = "not_started" | "waiting" | "internal_query" | "client_query" | "in_progress" | "review" | "with_auditor" | "auditor_query" | "to_lodge" | "sent_for_sign" | "lodged" | "done";

export interface Attendance {
  id: string;
  user_id: string;
  work_date: string;
  clock_in: string;
  clock_out: string | null;
  /** Closed automatically at midnight India time because they forgot to log out. */
  auto_closed?: boolean;
}

export interface TimeEntry {
  id: string;
  user_id: string;
  work_date: string;
  client_id: string | null;
  job_id: string | null;
  hours: number;
  description: string;
  created_at?: string;
  /** Lines added by hand: start and end time (HH:MM:SS); the hours are worked out from them. */
  start_time?: string | null;
  end_time?: string | null;
  /** Typed by hand for a one-off client or job that isn't in the system (no client or job record is made). */
  client_text?: string | null;
  job_text?: string | null;
}

/** A break during the working day (Start break / End break), times from the server clock. */
export interface AttBreak { id: string; user_id: string; work_date: string; started_at: string; ended_at: string | null }
/** Daily break allowance in minutes. */
export const BREAK_ALLOWANCE_MIN = 45;
/** Minutes with no job timer running before the idle alert shows. */
export const IDLE_ALERT_MIN = 30;

export interface JobTimer {
  id: string;
  user_id: string;
  job_id: string | null;
  started_at: string;
  ended_at: string | null;
}

/** "<client_id> is the <relation> of <related_id>", e.g. Jane is the director of ABC Pty Ltd. */
export interface ClientLink { id: string; client_id: string; related_id: string; relation: string; created_by: string | null; created_at: string }
