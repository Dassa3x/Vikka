import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { MarketplaceEligibility } from "../services/profile";
import { EligibilityNotice, eligibilityLabel, eligibilityProblems } from "./EligibilityNotice";

const base: MarketplaceEligibility = {
  eligible: false,
  studentEligible: false,
  adminExempt: false,
  demoAccess: false,
  demoAdmin: false,
  role: "buyer",
  email: "name@student.cinec.edu",
  emailConfirmed: true,
  studentEmail: true,
  registrationNoSet: false,
};

describe("eligibilityProblems", () => {
  it("asks only for the registration number when the student address is confirmed", () => {
    expect(eligibilityProblems(base)).toEqual(["Save your CINEC registration number in Account Settings."]);
  });

  it("asks for the student address first, then for confirmation", () => {
    expect(eligibilityProblems({ ...base, studentEmail: false })).toEqual([
      "This account must use a student.cinec.edu email address.",
    ]);
    expect(eligibilityProblems({ ...base, emailConfirmed: false })).toEqual([
      "Confirm your student.cinec.edu email address with the link we sent.",
    ]);
  });

  it("has nothing to ask once the number is saved", () => {
    expect(eligibilityProblems({ ...base, eligible: true, studentEligible: true, registrationNoSet: true })).toEqual([]);
  });

  it("never asks an approved demo account for a student address", () => {
    expect(
      eligibilityProblems({ ...base, eligible: true, demoAccess: true, studentEmail: false, emailConfirmed: false }),
    ).toEqual([]);
  });
});

describe("eligibilityLabel", () => {
  it("never calls an unverified account verified", () => {
    expect(eligibilityLabel(null)).toBe("Account");
    expect(eligibilityLabel(base)).toBe("Verification incomplete");
    expect(eligibilityLabel({ ...base, eligible: true, studentEligible: true, registrationNoSet: true })).toBe(
      "Verified student",
    );
    expect(
      eligibilityLabel({ ...base, eligible: true, adminExempt: true, role: "admin", studentEmail: false }),
    ).toBe("Admin");
  });

  it("labels an approved demo account as a campus demo, not a verified student", () => {
    expect(
      eligibilityLabel({ ...base, eligible: true, demoAccess: true, demoAdmin: true, studentEmail: false, role: "admin" }),
    ).toBe("Campus demo");
  });
});

describe("EligibilityNotice", () => {
  it("lists what is missing and opens account settings", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<EligibilityNotice eligibility={base} onAction={onAction} />);

    expect(screen.getByRole("status")).toHaveTextContent("Finish your student verification");
    expect(screen.getByText("Save your CINEC registration number in Account Settings.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Open account settings" }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("explains demo access instead of asking for a student address", () => {
    render(
      <EligibilityNotice
        eligibility={{ ...base, eligible: true, demoAccess: true, studentEmail: false, emailConfirmed: false }}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("This account has campus demo access.");
    expect(screen.queryByText(/student.cinec.edu email and a saved registration number./)).not.toBeInTheDocument();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("uses the title it is given and works without an action", () => {
    render(<EligibilityNotice eligibility={{ ...base, studentEmail: false }} title="You cannot post a listing yet" />);

    expect(screen.getByRole("heading", { name: "You cannot post a listing yet" })).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
