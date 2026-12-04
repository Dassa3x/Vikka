import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { MarketplaceEligibility } from "../services/profile";
import { EligibilityNotice, eligibilityLabel, eligibilityProblems } from "./EligibilityNotice";

const base: MarketplaceEligibility = {
  eligible: false,
  studentEligible: false,
  campusVerified: false,
  campusComingSoon: true,
  adminExempt: false,
  demoAccess: false,
  demoAdmin: false,
  role: "buyer",
  email: "someone@example.com",
  emailConfirmed: false,
  studentEmail: false,
  registrationNoSet: false,
};

describe("eligibilityProblems", () => {
  it("asks only for the email confirmation", () => {
    expect(eligibilityProblems(base)).toEqual([
      "Open the confirmation link we emailed you to finish setting up your account.",
    ]);
  });

  it("has nothing to ask once the address is confirmed", () => {
    expect(eligibilityProblems({ ...base, eligible: true, emailConfirmed: true })).toEqual([]);
  });

  it("never asks for a student address or a registration number", () => {
    const problems = eligibilityProblems({ ...base, eligible: true, emailConfirmed: true, studentEmail: false });
    expect(problems.join(" ")).not.toMatch(/student\.cinec\.edu|registration/i);
  });
});

describe("eligibilityLabel", () => {
  it("never calls an unverified account verified", () => {
    expect(eligibilityLabel(null)).toBe("Account");
    expect(eligibilityLabel(base)).toBe("Email not confirmed");
    expect(eligibilityLabel({ ...base, eligible: true, emailConfirmed: true })).toBe("Member");
    expect(eligibilityLabel({ ...base, eligible: true, emailConfirmed: true, adminExempt: true, role: "admin" })).toBe(
      "Admin",
    );
  });

  it("labels an approved demo account as a campus demo, not a verified student", () => {
    expect(
      eligibilityLabel({ ...base, eligible: true, emailConfirmed: true, demoAccess: true, demoAdmin: true, role: "admin" }),
    ).toBe("Campus demo");
  });

  it("never uses the word verified for any state", () => {
    const states: MarketplaceEligibility[] = [
      base,
      { ...base, eligible: true, emailConfirmed: true },
      { ...base, eligible: true, emailConfirmed: true, demoAccess: true },
      { ...base, eligible: true, emailConfirmed: true, adminExempt: true, role: "admin" },
    ];
    for (const state of states) {
      expect(eligibilityLabel(state).toLowerCase()).not.toContain("verified");
    }
  });
});

describe("EligibilityNotice", () => {
  it("lists what is missing and opens account settings", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<EligibilityNotice eligibility={base} onAction={onAction} />);

    expect(screen.getByRole("status")).toHaveTextContent("Your account");
    expect(
      screen.getByText("Open the confirmation link we emailed you to finish setting up your account."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Open account settings" }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("says the account is set up when the address is confirmed", () => {
    render(<EligibilityNotice eligibility={{ ...base, eligible: true, emailConfirmed: true }} />);

    expect(screen.getByRole("status")).toHaveTextContent("You are all set");
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows campus verification as coming soon and blocks nothing with it", () => {
    render(<EligibilityNotice eligibility={{ ...base, eligible: true, emailConfirmed: true }} />);

    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent("Campus verification — coming soon.");
    expect(notice).toHaveTextContent("not needed today");
    expect(notice).not.toHaveTextContent("Verified student");
  });

  it("uses the title it is given and works without an action", () => {
    render(<EligibilityNotice eligibility={base} title="Confirm your email to post" />);

    expect(screen.getByRole("heading", { name: "Confirm your email to post" })).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
