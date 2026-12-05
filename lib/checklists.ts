/** Standard steps for each type of job. Ticks are saved per job (job_checks). */
const BAS = ["Bank accounts reconciled to statements", "Sales and income checked", "Purchases and GST coding checked", "Payroll / PAYG withholding (W1, W2) agrees to STP", "Fuel tax credits, capital purchases and adjustments checked", "Compared with last period, variances explained", "BAS figures checked by preparer"];
const RETURN = ["Prior year return and notes reviewed", "ATO pre-fill report downloaded", "Income: salary, interest, dividends, rental and other income", "Deductions and receipts checked", "Private health, HELP/HECS and Medicare checked", "Prior year carried forward losses and balances checked", "Workpapers saved in Files"];
const ENTITY = ["Prior year financials and return reviewed", "Bank and loan accounts reconciled", "Trial balance reviewed, coding checked", "GST and BAS figures agree to the ledger", "Payroll, super and PAYG agree to STP", "Div 7A / loans and related party balances checked", "Depreciation and assets register updated", "Tax reconciliation and return prepared", "Workpapers saved in Files"];
// Older processing lists, kept so jobs already ticked against them still show their ticks.
const LEGACY: Record<string, string[]> = {
  itr: RETURN, ctr: ENTITY,
  trust: [...ENTITY.slice(0, -2), "Trust distribution resolution checked", "Beneficiary distributions calculated", "Tax reconciliation and return prepared", "Workpapers saved in Files"],
  partnership: [...ENTITY.slice(0, -2), "Partner distributions calculated", "Tax reconciliation and return prepared", "Workpapers saved in Files"],
  smsf: ["Bank and investment statements received", "Contributions checked against caps", "Pensions and minimum payments checked", "Investment income and market values updated", "Financial statements prepared", "Member statements prepared", "Sent to the auditor", "Audit queries answered"],
  fin: ["Trial balance reviewed", "Balance sheet accounts reconciled", "Profit and loss reviewed against last year", "Notes and statements prepared"],
  fbt: ["Cars and logbooks", "Entertainment and meals", "Loans and other benefits", "Employee contributions", "FBT calculation checked"],
  tpar: ["Contractor payments listed", "ABNs and details checked", "Totals agree to the ledger"],
  ias: ["PAYG instalment amount or rate checked", "PAYG withholding agrees to STP", "Compared with last period"],
  payroll: ["Timesheets and pay changes received", "Pay run processed and checked", "Super calculated", "STP lodged", "Payslips sent"],
};

// ---------- Company tax return ----------
const CTR_PROC = [
  "All bank, loan and credit card accounts reconciled to the 30 June statements",
  "Whole-year sales and income checked against invoices and bank deposits",
  "Whole-year expenses checked: coding, private use and capital items taken out",
  "GST reconciled: ledger agrees to the four BAS lodged, differences adjusted",
  "Wages, PAYG withholding and super agree to the STP finalisation",
  "Super paid by the due date to be deductible this year (super guarantee and director super)",
  "Debtors, creditors, accruals and prepayments brought to account at 30 June",
  "Closing stock and work in progress recorded (stocktake received)",
  "Depreciation worked out and asset register updated (instant asset write-off or small business pool)",
  "Asset sales: profit or loss and any capital gain worked out",
  "Shareholder and director loans checked for Division 7A (minimum repayment made or loan agreement in place)",
  "Related party transactions, directors' fees and dividends checked",
  "ATO integrated client account and income tax account agree to the ledger (GST, PAYG withholding, instalments, tax payable)",
  "PAYG instalments paid this year credited against the tax",
  "Franking account updated, no franking deficit, dividend statements issued",
  "Tax reconciliation: non-deductible items added back (entertainment, fines, private use, penalties)",
  "Carried forward tax losses checked (continuity of ownership or same business test)",
  "Tax rate confirmed: base rate entity 25% or 30%",
  "FBT, R&D, fuel tax credits and other schedules considered",
  "Financial statements and company tax return prepared",
  "Workpapers saved in Files",
];
const CTR = {
  ir: ["Prior year tax return, financial statements and workpapers reviewed", "ATO portal checked: integrated client account, income tax account and lodgment list downloaded", "All BAS lodged for the year downloaded", "Bank, loan and credit card statements to 30 June received", "STP finalisation, payroll summary and super payment report received", "Asset purchases and sales listed with invoices", "Opening balances agree to last year's balance sheet", "Anything missing listed (raise a query for it)"],
  proc: CTR_PROC,
  review: ["Financial statements and tax return agree (profit, equity, tax payable)", "Balance sheet accounts tie to statements and reconciliations", "GST, PAYG withholding and super reconciliations checked", "Division 7A and related party loans checked", "Tax rate, losses and franking account checked", "Compared with last year, big movements explained", "Review notes cleared"],
  sign: ["Financial statements, tax return and summary of tax payable prepared", "Directors' declaration and minutes prepared", "Tax payable or refund and due date explained to the client", "Sent for signing", "Signed declaration saved in Files"],
  lodge: ["Company tax return lodged with the ATO", "Lodgment receipt saved in Files", "Payment details (PRN and due date) sent to the client", "Next year's PAYG instalment amount or rate noted", "ASIC details and annual review date checked"],
};

// ---------- Individual tax return ----------
const ITR = {
  ir: ["Prior year return and notes reviewed", "ATO pre-fill report downloaded (income statements, interest, dividends, private health)", "Client's documents received: income statements, interest, dividends and receipts", "ABN or sole trader records received (sales, expenses, BAS lodged)", "Rental property papers received: agent's annual statement, loan interest, rates, insurance", "Shares, crypto or property sold this year listed (buy and sell details)", "Spouse income, dependants and private health details confirmed", "Anything missing listed (raise a query for it)"],
  proc: [
    "Income verified: salary and wages agree to income statements marked tax ready",
    "Allowances, lump sums, termination payments and government payments checked",
    "Interest, dividends and franking credits agree to pre-fill and statements",
    "ABN income verified: sales agree to bank and BAS, expenses checked, personal services income rules checked",
    "Partnership and trust distributions entered from the entity's return",
    "Investment property: rent, agent fees, interest, rates, insurance and repairs (capital items taken out)",
    "Investment property: depreciation schedule, days rented and ownership share checked",
    "Capital gains: cost base, sale price, 12-month discount and prior capital losses",
    "Foreign income and foreign tax offset checked",
    "Work-related deductions checked against receipts (car, home office, travel, self-education, clothing)",
    "Donations, tax agent fees and income protection insurance",
    "Personal super contributions: notice of intent lodged and acknowledged",
    "Private health insurance statement and Medicare levy surcharge checked",
    "HELP or study loan and Medicare levy exemptions checked",
    "Tax offsets checked (seniors and pensioners, zone, invalid carer)",
    "Prior year losses carried forward",
    "Estimated refund or tax payable worked out and compared with last year",
    "Workpapers saved in Files",
  ],
  review: ["Income agrees to pre-fill, anything extra explained", "Deductions supported and reasonable compared with last year", "Business, rental and capital gains schedules checked", "Medicare, private health and HELP checked", "Refund or payable compared with last year, big changes explained", "Review notes cleared"],
  sign: ["Return and estimate summary prepared for the client", "Refund or amount payable explained to the client", "Sent for signing (client declaration)", "Signed declaration saved in Files"],
  lodge: ["Tax return lodged with the ATO", "Lodgment receipt saved in Files", "Client told the refund or amount to pay and the due date", "PAYG instalment notice explained (if one is coming)"],
};

// ---------- Trusts and partnerships share most of the company work ----------
const ENTITY_IR = (deed: string) => ["Prior year tax return, financial statements and workpapers reviewed", deed, "ATO portal checked: integrated client account, income tax account and lodgment list downloaded", "All BAS lodged for the year downloaded", "Bank, loan and credit card statements to 30 June received", "Payroll, STP finalisation and super reports received (if employees)", "Asset purchases and sales listed with invoices", "Anything missing listed (raise a query for it)"];
const ENTITY_BOOKS = CTR_PROC.slice(0, 11).filter((i) => !i.startsWith("Shareholder"));
const TRUST = {
  ir: ENTITY_IR("Trust deed checked: trustee, beneficiaries, income definition and vesting date"),
  proc: [
    ...ENTITY_BOOKS,
    "Loans to beneficiaries and unpaid present entitlements to a company checked (Division 7A)",
    "ATO integrated client account agrees to the ledger (GST, PAYG withholding, instalments)",
    "Distribution resolution made by 30 June as the deed requires",
    "Trust net income worked out and compared with accounting (distributable) income",
    "Capital gains and franked dividends streamed correctly (if the deed allows)",
    "Section 100A checked: distributions actually benefit the beneficiaries",
    "Family trust election and interposed entity elections checked",
    "Beneficiary TFNs and trustee beneficiary reporting checked",
    "Distributions to minors and non-residents checked (tax withheld where needed)",
    "Trust losses and carried forward losses checked",
    "Financial statements, trust tax return and beneficiary statements prepared",
    "Workpapers saved in Files",
  ],
  review: ["Financial statements and tax return agree", "Distribution resolution matches the return and beneficiary statements", "Balance sheet accounts tie to statements and reconciliations", "Division 7A, section 100A and trust elections checked", "Compared with last year, big movements explained", "Review notes cleared"],
  sign: ["Financial statements, distribution minutes and tax return prepared", "Distribution to each beneficiary explained to the trustee", "Sent for signing", "Signed declaration and minutes saved in Files"],
  lodge: ["Trust tax return lodged with the ATO", "Lodgment receipt saved in Files", "Each beneficiary's share sent for their own returns", "Next year's distribution resolution date noted (before 30 June)"],
};
const PARTNERSHIP = {
  ir: ENTITY_IR("Partnership agreement checked: partners and profit-sharing ratio"),
  proc: [
    ...ENTITY_BOOKS,
    "ATO integrated client account agrees to the ledger (GST, PAYG withholding)",
    "Partner drawings, salaries and capital accounts checked",
    "Net income worked out and split by the profit-sharing ratio",
    "Partners' interest on capital and related party transactions checked",
    "Personal services income and non-commercial loss rules checked",
    "Financial statements, partnership return and partner statements prepared",
    "Workpapers saved in Files",
  ],
  review: ["Financial statements and return agree", "Profit split matches the agreement and partner statements", "Balance sheet accounts tie to statements and reconciliations", "Compared with last year, big movements explained", "Review notes cleared"],
  sign: ["Financial statements and partnership return prepared", "Each partner's share explained", "Sent for signing", "Signed declaration saved in Files"],
  lodge: ["Partnership return lodged with the ATO", "Lodgment receipt saved in Files", "Each partner's share sent for their own returns"],
};

// ---------- SMSF ----------
const SMSF = {
  ir: ["Prior year financials, audit report and annual return reviewed", "Bank and investment statements to 30 June received", "Contribution details received (employer, personal, notices of intent)", "Pension details received (amounts paid, start dates)", "Investment documents received (property, shares, managed funds, crypto)", "Trust deed and investment strategy on file", "Anything missing listed (raise a query for it)"],
  proc: [
    "Bank and investment accounts reconciled to 30 June statements",
    "Contributions recorded and checked against concessional and non-concessional caps",
    "Members' total super balance and transfer balance account checked",
    "Pension minimum payments made, transfer balance account reports lodged",
    "Investment income, distributions and franking credits agree to tax statements",
    "Market values at 30 June updated (property valuation, shares, managed funds)",
    "Exempt pension income worked out (actuarial certificate if needed)",
    "In-house assets under 5%, related party transactions and sole purpose test checked",
    "Investment strategy reviewed and signed",
    "Financial statements and member statements prepared",
    "SMSF annual return prepared",
    "Workpapers saved in Files",
  ],
  audit: [
    "Financial statements, member statements and workpapers sent to the auditor",
    "Engagement letter and trustee representation letter signed",
    "Every auditor query answered",
    "Audit report and management letter received and saved in Files",
    "Contraventions (ACR) noted, if any",
  ],
  review: ["Financial statements, member statements and return agree", "Contributions and caps checked", "Pensions and minimum payments checked", "Market values and investment income checked", "Review notes cleared"],
  sign: ["Financial statements, member statements and return prepared", "Trustee declarations and minutes prepared", "Sent for signing", "Signed documents saved in Files"],
  lodge: ["SMSF annual return lodged with auditor details", "Lodgment receipt saved in Files", "Supervisory levy and any tax paid, client told the amount", "Members told their balances"],
};

// ---------- Others ----------
const FIN = {
  ir: ["Prior year financial statements reviewed", "Trial balance and general ledger received", "Bank and loan statements to balance date received", "Anything missing listed (raise a query for it)"],
  proc: ["Bank and loan accounts reconciled", "Trial balance reviewed, coding checked", "Balance sheet accounts reconciled (debtors, creditors, GST, payroll, loans)", "Depreciation and asset register updated", "Accruals, prepayments and stock brought to account", "Profit and loss compared with last year, variances explained", "Notes, statements and directors' declaration prepared", "Workpapers saved in Files"],
};
const FBT = {
  ir: ["Prior year FBT return reviewed", "List of employees and benefits received", "Car logbooks, odometer readings and running costs received", "Entertainment, loans and other benefit records received", "Anything missing listed (raise a query for it)"],
  proc: ["Cars: statutory or logbook method, days available and employee contributions", "Car parking benefits checked", "Entertainment and meals: 50/50 split or actual method", "Loans, expense payments and housing benefits", "Living away from home allowances checked", "Exempt benefits taken out (portable devices, minor benefits under $300)", "Employee contributions recorded", "Gross-up type 1 and type 2 and FBT payable worked out", "Reportable fringe benefits worked out for STP", "FBT return prepared", "Workpapers saved in Files"],
};
// ---------- Payroll (pay run from the client's timesheets) ----------
const PAYROLL = {
  ir: [
    "Timesheet received from the client for this pay period",
    "Timesheet checked: every employee, dates and hours (anything unclear asked of the client)",
    "Anything missing listed (raise a query for it)",
  ],
  proc: [
    "Hours from the timesheet entered for each employee: ordinary, overtime, weekend and public holiday",
    "Leave on the timesheet entered and balances updated",
    "Pay rates checked against the award, agreement or contract",
    "PAYG withholding checked against the ATO tax tables",
    "Super worked out at 12% of ordinary time earnings",
    "Gross, tax, super and net pay compared with the last pay run, differences explained",
    "Pay run report and draft payslips saved in Files",
  ],
  review: [
    "Pay run agrees to the timesheet: every employee and their hours",
    "Rates, leave, tax and super checked",
    "Net pay total agrees to the bank payment (ABA) file",
    "Review notes cleared",
  ],
  sign: [
    "Pay run summary (hours, gross and net pay per employee) sent to the client to approve",
    "Client approved the pay run",
    "Approval saved in Files",
  ],
  lodge: [
    "Pay run finalised and payslips emailed to employees",
    "Bank payment (ABA) file or pay summary sent to the client to pay wages",
    "STP pay event lodged with the ATO and accepted",
    "Super paid through the clearing house so it reaches the funds within 7 days of payday",
    "STP receipt and final payslips saved in Files",
  ],
};
const TPAR = {
  proc: ["Industry checked: building, cleaning, courier, road freight, IT, security or government grants", "Contractor payments listed from the ledger", "ABNs checked on the ABN lookup, names and addresses correct", "Amounts paid include GST where charged", "Totals agree to the ledger", "TPAR prepared (due 28 August)"],
};
const IAS = {
  proc: ["PAYG instalment amount or rate checked against the ATO notice", "Instalment income worked out (if using the rate)", "Variation considered if income has changed", "PAYG withholding agrees to STP", "Compared with last period"],
};

/** The long lists used before December 2026. Only used so ticks against them don't switch a job to an older list. */
const PREVIOUS: Record<string, string[]> = { bas: BAS, ias: IAS.proc, payroll: PAYROLL.proc, itr: ITR.proc, ctr: CTR.proc, trust: TRUST.proc, partnership: PARTNERSHIP.proc,
  smsf: SMSF.proc, fin: FIN.proc, fbt: FBT.proc, tpar: TPAR.proc };

// ---------- Trimmed lists (December 2026): only the steps that must not be missed ----------
const MISSING = "Anything missing listed (raise a query for it)";
const T_ITR = {
  ir: ["Prior year return reviewed", "ATO pre-fill report downloaded", MISSING],
  proc: ["Income agrees to the pre-fill and income statements", "Rental, business and capital gains checked (if any)", "Deductions checked against receipts", "Private health, Medicare and HELP checked", "Refund or payable compared with last year"],
  review: ["Income and deductions supported", "Review notes cleared"],
  sign: ["Refund or amount payable explained to the client", "Signed declaration saved in Files"],
  lodge: ["Tax return lodged with the ATO", "Client told the refund or amount to pay and the due date"],
};
const T_CTR = {
  ir: ["Prior year return and financial statements reviewed", "ATO portal checked (integrated client account and income tax account)", MISSING],
  proc: ["Bank, loan and credit card accounts reconciled to 30 June", "GST reconciled to the BAS lodged", "Wages, PAYG withholding and super agree to STP (super paid on time)", "Depreciation and asset register updated", "Division 7A loans checked", "ATO accounts agree to the ledger", "Tax reconciliation, financial statements and return prepared"],
  review: ["Financial statements and tax return agree", "Division 7A, losses and tax rate checked", "Review notes cleared"],
  sign: ["Tax payable and due date explained to the client", "Signed declaration saved in Files"],
  lodge: ["Company tax return lodged with the ATO", "Payment details (PRN and due date) sent to the client"],
};
const T_TRUST = {
  ir: ["Prior year return and financial statements reviewed", "Trust deed checked (beneficiaries and vesting date)", MISSING],
  proc: ["Bank and loan accounts reconciled to 30 June", "GST reconciled to the BAS lodged", "Distribution resolution made by 30 June", "Section 100A and Division 7A checked", "Beneficiary TFNs and distributions checked", "Financial statements, trust return and beneficiary statements prepared"],
  review: ["Financial statements and tax return agree", "Distribution resolution matches the return", "Review notes cleared"],
  sign: ["Distribution to each beneficiary explained to the trustee", "Signed declaration and minutes saved in Files"],
  lodge: ["Trust tax return lodged with the ATO", "Each beneficiary's share sent for their own returns"],
};
const T_PART = {
  ir: ["Prior year return and financial statements reviewed", "Partnership agreement checked (profit-sharing ratio)", MISSING],
  proc: ["Bank and loan accounts reconciled to 30 June", "GST reconciled to the BAS lodged", "Net income split by the profit-sharing ratio", "Financial statements, partnership return and partner statements prepared"],
  review: ["Profit split matches the agreement and partner statements", "Review notes cleared"],
  sign: ["Each partner's share explained", "Signed declaration saved in Files"],
  lodge: ["Partnership return lodged with the ATO", "Each partner's share sent for their own returns"],
};
const T_SMSF = {
  ir: ["Prior year financials, audit report and return reviewed", "Bank and investment statements to 30 June received", MISSING],
  proc: ["Bank and investment accounts reconciled to 30 June", "Contributions checked against the caps", "Pension minimum payments checked", "Market values at 30 June updated", "Financial statements, member statements and annual return prepared"],
  audit: ["Sent to the auditor", "Every auditor query answered", "Audit report saved in Files"],
  review: ["Financial statements, member statements and return agree", "Review notes cleared"],
  sign: ["Trustee declarations and minutes prepared", "Signed documents saved in Files"],
  lodge: ["SMSF annual return lodged with auditor details", "Supervisory levy and tax payable sent to the client"],
};
const T_FIN = { proc: ["Bank and loan accounts reconciled", "Balance sheet accounts reconciled", "Profit and loss compared with last year", "Statements and directors' declaration prepared"] };
const T_FBT = {
  proc: ["Cars worked out (statutory or logbook)", "Entertainment and other benefits worked out", "Employee contributions recorded", "FBT payable worked out and return prepared"],
  lodge: ["FBT return lodged with the ATO", "FBT payable and due date sent to the client"],
};
const NONE = { ir: [] as string[], proc: [] as string[], review: [] as string[], audit: [] as string[], sign: [] as string[], lodge: [] as string[] };

export const CHECKLISTS: Record<string, string[]> = {
  bas: ["Bank accounts reconciled to statements", "Sales, purchases and GST coding checked", "PAYG withholding (W1, W2) agrees to STP", "Compared with last period, variances explained"],
  ias: ["PAYG instalment amount or rate checked against the ATO notice", "PAYG withholding agrees to STP"],
  payroll: [],
  bookkeeping: ["Transactions coded", "Bank reconciled", "Queries listed for the client"],
  itr: T_ITR.proc,
  ctr: T_CTR.proc,
  trust: T_TRUST.proc,
  partnership: T_PART.proc,
  smsf: T_SMSF.proc,
  fin: T_FIN.proc,
  fbt: T_FBT.proc,
  tpar: ["Contractor payments listed from the ledger", "ABNs checked", "Totals agree to the ledger"],
  ato_payment: [] as string[],
  sgc: ["Shortfall, interest and admin fee worked out", "SGC statement lodged by the due date", "Client told the amount and how to pay"],
  ato_comm: [] as string[],
  company_formation: [] as string[],
  other: [] as string[],
  asic: ["Company statement reviewed", "Annual fee paid or invoiced", "Solvency resolution signed"],
};

/** First task on every job: look over what the client sent and get the data into the software. */
export const IR_DEFAULT = [
  "All documents from the client received and checked",
  MISSING,
];
const REVIEW_DEFAULT = ["Figures agree to the ledger and source documents", "Review notes cleared"];
const SIGN_DEFAULT = ["Sent for signing", "Signed copy saved in Files"];
const LODGE_DEFAULT = ["Lodged with the ATO", "Lodgment receipt saved in Files"];
const BAS_LODGE = ["BAS lodged with the ATO", "Amount payable, PRN and due date sent to the client"];
/** SMSF items that moved from Processing to the Audit step: ticking them before doesn't mean an old list. */
const MOVED_TO_AUDIT = new Set(["Sent to the auditor", "Audit queries answered and audit report received"]);
/** Jobs with no checklists at all. */
export const NO_CHECKLIST = ["ato_payment", "ato_comm", "other"];
interface Lists { ir: string[]; review: string[]; audit: string[]; sign: string[]; lodge: string[] }
const TASKS: Record<string, Partial<Lists>> = {
  ctr: T_CTR, itr: T_ITR, trust: T_TRUST, partnership: T_PART, smsf: T_SMSF, fbt: T_FBT,
  tpar: { lodge: ["TPAR lodged with the ATO", "Lodgment receipt saved in Files"] },
  bas: { lodge: BAS_LODGE }, ias: { lodge: BAS_LODGE },
  // Pay runs: no checklist at any stage (they still move through Processing, Review, Super paid and STP lodged).
  payroll: NONE,
};
// Nothing to tick on these jobs: just start, do the work and complete it.
for (const k of NO_CHECKLIST) TASKS[k] = { ir: [], review: [], sign: [], lodge: [] };

/** Checklist keys: Initial review "IR: x", Review "RV: x", SMSF Audit "AU: x", Client signature "SG: x", Lodge "LG: x", Processing just "x". */
export const KEY = { ir: (i: string) => `IR: ${i}`, review: (i: string) => `RV: ${i}`, audit: (i: string) => `AU: ${i}`, sign: (i: string) => `SG: ${i}`, lodge: (i: string) => `LG: ${i}` };
const plain = (k: string) => k.replace(/^N\/A: /, "");

/** Every task's checklist for a job type. Jobs ticked against an older list keep that list. */
export function taskLists(service: string, ticked: string[] = [], opts: { noSign?: boolean } = {}) {
  const t = TASKS[service] ?? {};
  const has = new Set(ticked.map(plain));
  let proc = CHECKLISTS[service] ?? [];
  const old = LEGACY[service];
  const prev = new Set(PREVIOUS[service] ?? []);
  if (old && old.some((i) => has.has(i) && !proc.includes(i) && !prev.has(i) && !MOVED_TO_AUDIT.has(i))) proc = old;
  let ir = t.ir ?? IR_DEFAULT;
  if (service !== "payroll" && ir !== IR_DEFAULT && IR_DEFAULT.some((i) => has.has(KEY.ir(i)) && !ir.includes(i))) ir = IR_DEFAULT;
  if (service === "payroll" && opts.noSign) return { ir, proc, review: t.review ?? REVIEW_DEFAULT, audit: [], sign: [], lodge: [] };
  return { ir, proc, review: t.review ?? REVIEW_DEFAULT, audit: t.audit ?? [], sign: t.sign ?? SIGN_DEFAULT, lodge: t.lodge ?? LODGE_DEFAULT };
}
/** Jobs done in steps: each step has its own checklist. */
export const STEPS: Record<string, { title: string; items: string[] }[]> = {
  company_formation: [
    { title: "Directors and shareholders", items: ["Directors' full names, addresses, dates and places of birth", "Director ID for every director", "Shareholders and how many shares each", "Signed consents to act as director"] },
    { title: "Company name, office and rules", items: ["Name checked as available on ASIC", "Registered office and principal place of business", "Share classes and price per share", "Constitution or replaceable rules chosen"] },
    { title: "ASIC registration", items: ["Form 201 lodged with ASIC", "ASIC fee paid", "Certificate of registration and ACN saved to Files"] },
    { title: "Tax registrations", items: ["ABN registered", "TFN registered", "GST registered (if needed)", "PAYG withholding registered (if they'll have employees)"] },
    { title: "Company register and handover", items: ["Company register, share certificates and minutes prepared", "Documents signed by directors", "Handover pack sent to the client", "ASIC annual review date noted"] },
    { title: "Set up as a client", items: ["Company added as a new client", "Services ticked (BAS, company tax return, ASIC annual review)", "Bank feeds or bookkeeping set up"] },
  ],
};
for (const [svc, steps] of Object.entries(STEPS)) CHECKLISTS[svc] = steps.flatMap((s) => s.items);
export const checklistFor = (service: string) => CHECKLISTS[service] ?? [];
