/**
 * Explains why an account cannot post listings or send requests yet.
 *
 * The state comes from public.my_marketplace_eligibility (see
 * services/profile.ts). Nothing is recomputed here from data the browser
 * happens to have, so the screen always matches the database rule.
 *
 * During the campus presentation a small allow list of team accounts is
 * granted marketplace access without a student address (migration
 * 20261204180000). Those accounts come back as `demoAccess`, and every screen
 * here says so instead of asking for a student address they do not have. The
 * student rule itself is unchanged and still drives every other account.
 */

import type { MarketplaceEligibility } from "../services/profile";

/** What the account still needs, in the order a student can fix it. */
export function eligibilityProblems(eligibility: MarketplaceEligibility): string[] {
  const problems: string[] = [];

  // An approved demo account is allowed in without a student address; there is
  // nothing for it to fix, so it is never asked to.
  if (eligibility.demoAccess) return problems;

  if (!eligibility.studentEmail) {
    problems.push("This account must use a student.cinec.edu email address.");
  } else if (!eligibility.emailConfirmed) {
    problems.push("Confirm your student.cinec.edu email address with the link we sent.");
  } else if (!eligibility.registrationNoSet) {
    problems.push("Save your CINEC registration number in Account Settings.");
  }

  return problems;
}

/** Short account label. Never says "verified" for an account that is not. */
export function eligibilityLabel(eligibility: MarketplaceEligibility | null): string {
  if (!eligibility) return "Account";
  if (!eligibility.eligible) return "Verification incomplete";
  if (eligibility.demoAccess) return "Campus demo";
  return eligibility.adminExempt && !eligibility.studentEligible ? "Admin" : "Verified student";
}

export function EligibilityNotice({
  eligibility,
  title = "Finish your student verification",
  actionLabel = "Open account settings",
  onAction,
}: {
  eligibility: MarketplaceEligibility;
  title?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const problems = eligibilityProblems(eligibility);

  return (
    <section className="eligibility-notice" role="status">
      <h2>{title}</h2>
      {eligibility.demoAccess ? (
        <p>
          This account has campus demo access. It can post listings and send requests
          without a student.cinec.edu address while the demonstration runs.
        </p>
      ) : (
        <p>
          Posting listings and sending requests are open to accounts with a confirmed
          student.cinec.edu email and a saved registration number.
        </p>
      )}
      <ul>
        {problems.map((problem) => (
          <li key={problem}>{problem}</li>
        ))}
      </ul>
      {onAction && (
        <div>
          <button type="button" className="btn btn-secondary" onClick={onAction}>
            {actionLabel}
          </button>
        </div>
      )}
    </section>
  );
}
