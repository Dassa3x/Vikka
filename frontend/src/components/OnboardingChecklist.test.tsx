import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { OnboardingChecklist } from "./OnboardingChecklist";
import type { MarketplaceEligibility } from "../services/profile";

const base: MarketplaceEligibility = {
  eligible: true,
  studentEligible: false,
  campusVerified: false,
  campusComingSoon: true,
  adminExempt: false,
  demoAccess: false,
  demoAdmin: false,
  role: "buyer",
  email: "someone@example.com",
  emailConfirmed: true,
  studentEmail: false,
  registrationNoSet: false,
};

const renderChecklist = (
  eligibility: MarketplaceEligibility,
  hasListings: boolean,
  hasRequests: boolean,
) => {
  const onOpenSettings = vi.fn();
  const onPost = vi.fn();
  const onBrowse = vi.fn();
  render(
    <OnboardingChecklist
      eligibility={eligibility}
      hasListings={hasListings}
      hasRequests={hasRequests}
      onOpenSettings={onOpenSettings}
      onPost={onPost}
      onBrowse={onBrowse}
    />,
  );
  return { onOpenSettings, onPost, onBrowse };
};

describe("OnboardingChecklist", () => {
  it("shows nothing once every step is done", () => {
    const { container } = render(
      <OnboardingChecklist
        eligibility={base}
        hasListings
        hasRequests
        onOpenSettings={vi.fn()}
        onPost={vi.fn()}
        onBrowse={vi.fn()}
      />,
    );
    expect(container.textContent).toBe("");
  });

  it("lists the remaining steps with their actions", async () => {
    const { onPost, onBrowse } = renderChecklist(base, false, false);

    expect(screen.getByText("Post your first listing")).toBeTruthy();
    expect(screen.getByText("Send or answer a request")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Create a listing" }));
    await userEvent.click(screen.getByRole("button", { name: "Browse listings" }));
    expect(onPost).toHaveBeenCalledTimes(1);
    expect(onBrowse).toHaveBeenCalledTimes(1);
  });

  it("asks only for the email confirmation, never for campus details", async () => {
    const { onOpenSettings } = renderChecklist({ ...base, eligible: false, emailConfirmed: false }, false, false);

    expect(screen.getByText("Confirm your email address")).toBeTruthy();
    expect(screen.getByText(/Open the link we emailed you/)).toBeTruthy();
    expect(screen.queryByText(/registration number/i)).toBeNull();
    expect(screen.queryByText(/student\.cinec\.edu/)).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Resend the link" }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("does not ask an admin for campus verification", () => {
    renderChecklist({ ...base, adminExempt: true, role: "admin" }, false, false);
    expect(document.querySelectorAll("li.is-done")).toHaveLength(1);
    expect(screen.queryByText(/registration number/i)).toBeNull();
    expect(screen.queryByText(/student\.cinec\.edu/)).toBeNull();
  });

  it("does not ask an approved demo account for campus verification", () => {
    renderChecklist({ ...base, demoAccess: true, demoAdmin: true }, false, false);
    expect(document.querySelectorAll("li.is-done")).toHaveLength(1);
    expect(screen.queryByText(/registration number/i)).toBeNull();
    expect(screen.queryByText(/Change the account email/)).toBeNull();
  });
});
