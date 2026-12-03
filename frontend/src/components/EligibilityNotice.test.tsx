import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { MarketplaceEligibility } from "../services/profile";
import { EligibilityNotice, eligibilityLabel, eligibilityProblems } from "./EligibilityNotice";

const base: MarketplaceEligibility = {
  eligible: false,
  studentEligible: false,
  adminExempt: false,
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

  it("uses the title it is given and works without an action", () => {
    render(<EligibilityNotice eligibility={{ ...base, studentEmail: false }} title="You cannot post a listing yet" />);

    expect(screen.getByRole("heading", { name: "You cannot post a listing yet" })).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
