/**
 * First steps for a new account.
 *
 * Every step is derived from data the database already holds: the eligibility
 * function for the email and the registration number, the student's own
 * listings and requests for the rest. Nothing is stored as "seen" and no step
 * is ticked without the database saying so.
 */

import type { MarketplaceEligibility } from "../services/profile";

export function OnboardingChecklist({
  eligibility,
  hasListings,
  hasRequests,
  onOpenSettings,
  onPost,
  onBrowse,
}: {
  eligibility: MarketplaceEligibility;
  hasListings: boolean;
  hasRequests: boolean;
  onOpenSettings: () => void;
  onPost: () => void;
  onBrowse: () => void;
}) {
  const studentDone = eligibility.studentEmail && eligibility.emailConfirmed;
  // A demo account was let in on purpose, so the two student-verification steps
  // are already settled for it and must not ask for anything it cannot do.
  const verificationDone = studentDone || eligibility.adminExempt || eligibility.demoAccess;
  const steps = [
    {
      label: "Use a confirmed student.cinec.edu email address",
      done: verificationDone,
      note: eligibility.demoAccess
        ? "Campus demo accounts do not need student verification."
        : eligibility.adminExempt
          ? "Admin accounts do not need student verification."
          : studentDone
          ? ""
          : eligibility.studentEmail
            ? "Confirm the address with the link we sent."
            : "Change the account email in Account Settings.",
      action: "Open account settings",
      onClick: onOpenSettings,
    },
    {
      label: "Save your CINEC registration number",
      done: eligibility.registrationNoSet || verificationDone,
      note: eligibility.registrationNoSet || verificationDone ? "" : "It is saved once and cannot be changed later.",
      action: "Open account settings",
      onClick: onOpenSettings,
    },
    {
      label: "Post your first listing",
      done: hasListings,
      note: hasListings ? "" : "An admin approves it before it is public.",
      action: "Create a listing",
      onClick: onPost,
    },
    {
      label: "Send or answer a request",
      done: hasRequests,
      note: hasRequests ? "" : "Contact details are shared once a request is sent.",
      action: "Browse listings",
      onClick: onBrowse,
    },
  ];

  if (steps.every((step) => step.done)) return null;

  return (
    <section className="panel onboarding">
      <h2>Get started</h2>
      <ol>
        {steps.map((step) => (
          <li key={step.label} className={step.done ? "is-done" : ""}>
            <span className="onboarding-state" aria-hidden="true">
              {step.done ? "✓" : "•"}
            </span>
            <div>
              <strong>{step.label}</strong>
              {!step.done && step.note && <p>{step.note}</p>}
              {!step.done && (
                <button type="button" className="link-button" onClick={step.onClick}>
                  {step.action}
                </button>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
