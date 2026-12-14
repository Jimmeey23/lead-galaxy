# Lead conversion rule

Version: `member-or-email-eligible-sale-v10`

A lead is Converted only if at least one Sales row meets all of these conditions:

1. Nonempty Member ID exactly matches the lead's Member ID. When the lead has no Member ID, or its Member ID has no Sales rows, the lead's email (case-insensitive) is matched against Customer Email as a fallback. The lead's `joinedBy` records which key matched.
2. Payment Status is Succeeded, Sec. Is Voided is not TRUE, and Payment Value is positive.
3. Payment Date is on a calendar date on or after the lead's Created At date. Same-day purchases qualify.
4. The purchase is not Retail or a Money Credits product.
5. The sale is not the purchase that paid for the member's intro visit: their first-ever checked-in visit (same membership name bought on or before that visit). Later repurchases of the same membership count. A member who trialled before the lead was created converts with a pack bought afterwards, even if that pack paid for their first post-lead visit.
6. The membership/product name does not contain 2 For 1 or Intro Pack. **Bengaluru exception:** for Bengaluru leads (Kenkere / Copper + Cloves / Plash studio; the Momence account 33905 is used only when the studio is unknown, because Mumbai leads can sit in the Bengaluru account), a 2 For 1 bought on or after the member's first trial class counts, unless it paid for that first class. Matching ignores case and normalizes whitespace, punctuation, hyphens, `&`, and `+`. Copper + Cloves Single Class Package and Copper + Cloves Credit count as conversions unless they are the membership used for the trial visit (rule 5).

Name/category checks use Cleaned Category, Cleaned Product, Payment Item and Sec. Membership Name. At implementation, Sec. Membership Name is blank (`-`) throughout the current source, so Payment Item and Cleaned Product supply the product identity. Money-credit products are excluded; use of money credits as payment tender does not itself exclude an otherwise eligible membership purchase.

The earliest qualifying sale determines Converted At and days to conversion. Source conversion labels and dates are retained as raw evidence only. The flag, display status, date, KPI, filters, exports and drilldowns all consume the same calculated result. Conversion status is not manually editable.

A successfully read Sales source with no qualifying match produces Not Converted. Source/schema failures leave conversion Unverified and expose an enrichment warning. Cached data is versioned to avoid retaining earlier conversion rules after deployment.

This rule governs conversion eligibility. Existing total purchases, lifetime sales value and attendance measures retain their separate scopes; an unconverted lead may legitimately have purchases or revenue from excluded products or dates.

Validation:

- `node scripts/test-conversion.cjs`
- `npm run typecheck`
- Source reconciliation must use the current rule version, which includes same-day purchases. Previous strictly-later-day snapshot counts are superseded.
- Conversion and trial statuses are derived and cannot be manually overridden.

## Trial completion and Won

Trial Completed requires a Member ID match (email fallback, as for Sales) with a Check-ins row where Checked In is TRUE and Date (IST) is on or after lead creation. Product names, complimentary status and source trial labels do not establish attendance. The first qualifying date is saved as Trial Completed At. A Check-ins source failure produces Unverified attendance, not a confirmed Not Tried result.

Won is a separate stage-based measure: Stage Name equals Membership Sold, ignoring case and repeated whitespace. A Won lead can remain unconverted if its purchases do not meet the eligible-sales rule. Current source Status is retained in rawStatus for provenance.

Pattern intelligence uses transparent review rules for stage/evidence conflicts, repeated and templated comments, date sequencing, incomplete outcomes and attendance/comment conflicts. Findings include counts, affected IDs, owner-normalized rates and up to 100 evidence examples per finding. They do not prove that a copied template or stage is incorrect.

## v6 reporting definitions

- **Scope:** website leads only — any source containing "Website" except exactly "Website Form". Enforced server-side in `applyFilters` for every report, export and AI view.
- **Source of truth:** Momence Public API (`/api/v2/host/customer-leads`, both hosts). Momence decides lead existence, created date (converted to IST), source and stage. Sheet leads Momence does not have are excluded; Momence leads missing from the sheet are added. The reconciliation panel explains every count difference (sheet date, sheet source, missing from sheet, not in Momence, Momence date/source, repeat enquiry by phone).
- **Studios:** Kenkere House; Copper + Cloves (Indiranagar); Plash Pilates (Sadashivnagar); Supreme HQ; Kwality House. Unknown centres use the associate's majority studio. Leads only in Momence (no centre) take the studio of the same person's sheet lead (Member ID, phone, then email); failing that, the studio where they check in or buy most.
- **Stage groups:** New / Contacted · Trial Scheduled · Trial Completed · Membership Sold · Lost / Not Interested · Unresponsive.
- **Joins:** Sales and Check-ins join on Member ID, falling back to email.
- **LTV:** succeeded, non-voided sales on/after lead creation. Lifetime value kept as `lifetimeLtv`.
- **Retention:** a second visit after the trial; third visit when the trial used Newcomers 2 for 1. Rate = retained ÷ trial completers.
- **Edits:** a lead edit is reflected locally only after Momence accepts it.
