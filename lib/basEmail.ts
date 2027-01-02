/** Standard BAS document request emails for the client query on a BAS job.
 *  Master admins can change the wording (saved in email_templates as bas_request and bas_followup).
 *  {first_name}, {client}, {quarter_label}, {quarter_long}, {period_months}, {period_words}, {period_start}, {period_end}, {due_date} and {send_by} are filled in from the job.
 *  The Supertax signature (with "Kind Regards, Supertax Team") is added below by the server. */

export const BAS_TEMPLATES = {
  bas_request: {
    subject: "Documents required for your {quarter_label} BAS ({period_months})",
    body: `Hi {first_name},

Hope you are doing well.

Please provide the documents below so we can finalise your {quarter_long} BAS ({period_words}).

* Business bank statements from {period_start} to {period_end}, in both CSV and PDF
* Business bank balances as at {period_end}
* Details and supporting documents for any assets purchased during the quarter
* Details and supporting documents for any expenses
* Loan documents, if any
* ABN and address details for any contractors

The BAS is due on {due_date}. Please send the information as soon as possible to give us enough time to review and finalise it.

Please note that if the BAS is lodged late because information is missing or delayed, the ATO may impose a failure to lodge on time penalty.

Thank you for your cooperation.`,
  },
  bas_followup: {
    subject: "",
    body: `Hi {first_name},

Hope you are doing well.

We are following up on our previous email about the documents required to finalise your {quarter_label} BAS ({period_words}).

We have not yet received the requested information. Could you please review the email below and send us the outstanding documents, or an update, at your earliest convenience?

The BAS is due on {due_date}. Please send the information as soon as possible so we have enough time to prepare and lodge it before the due date.

Thank you for your cooperation.`,
  },
};
export type BasKey = keyof typeof BAS_TEMPLATES;
export const BAS_KEYS = Object.keys(BAS_TEMPLATES) as BasKey[];
export const BAS_LABEL: Record<BasKey, string> = { bas_request: "BAS documents request", bas_followup: "BAS follow-up (no reply yet)" };

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));
const dmy = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
const long = (d: Date) => d.toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
/** ATO due dates for quarterly BAS lodged through a tax agent. */
const AGENT_DUE: Record<number, [number, number]> = { 1: [11, 25], 2: [2, 28], 3: [5, 26], 4: [8, 25] };

/** The values for a BAS job's period, e.g. "Q2 FY27". Null when the period isn't a quarter. */
export function basVars(period: string, dueDate: string | null | undefined): Record<string, string> | null {
  const m = (period || "").match(/\bq([1-4])\s*fy\s*(\d{2,4})\b/i);
  if (!m) return null;
  const q = Number(m[1]); const fy = m[2].length === 2 ? 2000 + Number(m[2]) : Number(m[2]);
  const startM = [7, 10, 1, 4][q - 1]; const y = q <= 2 ? fy - 1 : fy;
  const start = iso(y, startM, 1); const end = iso(y, startM + 3, 0);
  const [dm, dd] = AGENT_DUE[q];
  // The ATO due date for the quarter (the job's own due date can be an internal deadline, so it isn't used here).
  void dueDate;
  const due = iso(q === 1 ? fy - 1 : fy, dm, dd);
  // A week before, moved back to the Friday if that falls on a weekend.
  const sendBy = new Date(due.getTime() - 7 * 864e5);
  while (sendBy.getUTCDay() === 0 || sendBy.getUTCDay() === 6) sendBy.setUTCDate(sendBy.getUTCDate() - 1);
  const mon = (d: Date) => d.toLocaleDateString("en-AU", { month: "long", timeZone: "UTC" });
  const dMon = (d: Date) => d.toLocaleDateString("en-AU", { day: "numeric", month: "long", timeZone: "UTC" });
  return { quarter_long: `Quarter ${q} FY${fy}`, period_months: `${mon(start)} to ${mon(end)} ${end.getUTCFullYear()}`, period_words: `${dMon(start)} to ${dMon(end)} ${end.getUTCFullYear()}`, quarter_label: `Q${q} FY${fy}`, period_start: dmy(start), period_end: dmy(end), due_date: long(due), send_by: long(sendBy) };
}
export const fillVars = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (x, k: string) => (k in v ? v[k] : x));
