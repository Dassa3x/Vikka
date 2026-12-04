import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { OnboardingChecklist } from "./OnboardingChecklist";
import type { MarketplaceEligibility } from "../services/profile";

const base: MarketplaceEligibility = {
  eligible: true,
  studentEligible: true,
  adminExempt: false,
  demoAccess: false,
  demoAdmin: false,
  role: "buyer",
  email: "a@student.cinec.edu",
  emailConfirmed: true,
  studentEmail: true,
  registrationNoSet: true,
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
    expect(screen.queryByText("Save your CINEC registration number")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Create a listing" }));
    await userEvent.click(screen.getByRole("button", { name: "Browse listings" }));
    expect(onPost).toHaveBeenCalledTimes(1);
    expect(onBrowse).toHaveBeenCalledTimes(1);
  });

  it("explains what is missing for an account that cannot use the marketplace yet", async () => {
    const { onOpenSettings } = renderChecklist(
      { ...base, eligible: false, studentEligible: false, studentEmail: false, registrationNoSet: false },
      false,
      false,
    );

    expect(screen.getByText(/Change the account email in Account Settings/)).toBeTruthy();
    expect(screen.getByText(/cannot be changed later/)).toBeTruthy();

    await userEvent.click(screen.getAllByRole("button", { name: "Open account settings" })[0]);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("does not ask an admin for student verification", () => {
    renderChecklist(
      { ...base, adminExempt: true, studentEligible: false, studentEmail: false, registrationNoSet: false },
      false,
      false,
    );
    expect(document.querySelectorAll("li.is-done")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Open account settings" })).toBeNull();
    expect(screen.getByRole("button", { name: "Create a listing" })).toBeTruthy();
  });

  it("does not ask an approved demo account for student verification", () => {
    renderChecklist(
      { ...base, demoAccess: true, demoAdmin: true, eligible: true, studentEligible: false, studentEmail: false, emailConfirmed: false, registrationNoSet: false },
      false,
      false,
    );
    expect(document.querySelectorAll("li.is-done")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Open account settings" })).toBeNull();
    expect(screen.queryByText(/Change the account email in Account Settings/)).toBeNull();
    expect(screen.queryByText(/cannot be changed later/)).toBeNull();
  });
});
