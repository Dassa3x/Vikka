/**
 * Explains the state of an account in the marketplace.
 *
 * The state comes from public.my_marketplace_eligibility (see
 * services/profile.ts). Nothing is recomputed here from data the browser
 * happens to have, so the screen always matches the database rule.
 *
 * Since migration 20261204190000 the rule is: a confirmed email address is
 * all a normal account needs. Campus verification exists in the product but
 * is not open yet, so it is shown as "Coming soon" and never as a badge, and
 * it never blocks a normal action. The only thing that can hold an account
 * back is an unconfirmed address.
 */

import type { MarketplaceEligibility } from "../services/profile";

/** What still stands between the account and posting. Usually nothing. */
export function eligibilityProblems(eligibility: MarketplaceEligibility): string[] {
  const problems: string[] = [];
  if (!eligibility.emailConfirmed) {
    problems.push("Open the confirmation link we emailed you to finish setting up your account.");
  }
  return problems;
}

/** Short account label. Never says "verified" for an account that is not. */
export function eligibilityLabel(eligibility: MarketplaceEligibility | null): string {
  if (!eligibility) return "Account";
  if (!eligibility.eligible) return "Email not confirmed";
  if (eligibility.adminExempt) return "Admin";
  if (eligibility.demoAccess) return "Campus demo";
  return "Member";
}

export function EligibilityNotice({
  eligibility,
  title = "Your account",
  actionLabel = "Open account settings",
  onAction,
}: {
  eligibility: MarketplaceEligibility;
  title?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const problems = eligibilityProblems(eligibility);
  const blocked = problems.length > 0;

  return (
    <section className="eligibility-notice" role="status">
      <h2>{blocked ? title : "You are all set"}</h2>
      <p>
        {blocked
          ? "One last step before you can post listings and send requests."
          : "You can post listings, upload photos and send requests with a confirmed email address. Nothing else is needed."}
      </p>
      {problems.length > 0 && (
        <ul>
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
      <p className="eligibility-coming-soon">
        <strong>Campus verification — coming soon.</strong> Later you will be able to
        add your CINEC student details and get a verified badge. It is not needed
        today and it is not shown on any account yet.
      </p>
      {onAction && blocked && (
        <div>
          <button type="button" className="btn btn-secondary" onClick={onAction}>
            {actionLabel}
          </button>
        </div>
      )}
    </section>
  );
}
