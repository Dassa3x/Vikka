import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("./components/CommunityFeatures", () => ({
  LiveNotificationsBell: () => <button type="button" aria-label="Notifications">Notifications</button>,
  LiveNotifications: ({ onReviewListing }: { onReviewListing?: () => void }) => (
    <button type="button" onClick={onReviewListing}>Open approval queue</button>
  ),
  LiveReviews: () => null,
  LiveListingReports: () => null,
  LiveDisputes: () => null,
  UnreadBadge: () => <span aria-label="2 unread notifications">2</span>,
}));
vi.mock("./lib/supabase", () => ({ supabase: { auth: {} } }));
vi.mock("./components/LiveListings", () => ({
  LiveListingForm: () => null,
  LiveOwnListings: () => null,
  LiveBrowse: () => null,
  LiveDetail: () => null,
  LiveAdminListings: () => null,
}));

import { Admin } from "./App";

describe("Admin notifications navigation", () => {
  it("shows an inbox and routes submission alerts to the approval queue", () => {
    const navigate = vi.fn();
    const onSection = vi.fn();
    render(<Admin navigate={navigate} section="Notifications" onSection={onSection} />);

    expect(screen.getByRole("button", { name: /Notifications/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Notifications" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open approval queue" }));
    expect(onSection).toHaveBeenCalledWith("Listing Approval");
  });
});
