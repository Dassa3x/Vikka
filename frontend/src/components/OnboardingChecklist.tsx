/**
 * First steps for a new account.
 *
 * Every step is derived from data the database already holds: the eligibility
 * function for the email, the account's own listings and requests for the
 * rest. Nothing is stored as "seen" and no step is ticked without the
 * database saying so.
 *
 * Campus verification is not part of the checklist. It is not open yet and no
 * normal action needs it, so asking a new account for a student address or a
 * registration number would send it looking for something it cannot do.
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
  onOpenSettings?: () => void;
  onPost: () => void;
  onBrowse: () => void;
}) {
  const emailDone = eligibility.emailConfirmed;
  const steps = [
    {
      label: "Confirm your email address",
      done: emailDone,
      note: emailDone ? "" : "Open the link we emailed you. Everything else is ready after that.",
      action: "Resend the link",
      onClick: onOpenSettings ?? onBrowse,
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
