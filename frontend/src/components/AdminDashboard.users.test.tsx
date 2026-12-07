import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpcMock } = vi.hoisted(() => ({ rpcMock: vi.fn() }));

vi.mock("../lib/supabase", () => ({
  supabase: { rpc: rpcMock, auth: {} },
}));

import { AdminDashboard } from "./AdminDashboard";

const profileDetails = {
  profile: {
    user_id: "user-1", full_name: "Amaya Perera", email: "amaya@example.com", role: "buyer",
    email_confirmed: true, account_created_at: "2026-12-01T10:00:00Z", last_sign_in_at: null,
    suspended: false, suspension_reason: null, warning_count: 0, contact_phone: "+94712345678",
    birth_year: 2002, faculty_name: "Faculty of Computing", cinec_id_number: "CINEC-2026-001",
  },
  listings: [{
    id: "listing-1", title: "Study calculator", listing_type: "sell", status: "approved",
    price: 2500, price_period: null, created_at: "2026-12-02T10:00:00Z", hidden_at: null,
  }],
  requests: [{
    id: "request-1", request_type: "sell", status: "completed", direction: "sent",
    listing_title: "Course textbook", counterparty_name: "Kasun Dissanayake", counterparty_email: "kasun@example.com",
    created_at: "2026-12-03T10:00:00Z", decided_at: "2026-12-03T11:00:00Z",
    start_date: null, end_date: null, handed_over_at: "2026-12-03T12:00:00Z",
    completed_at: "2026-12-03T12:30:00Z", agreed_price: 1200,
  }],
};

describe("Admin Users profile and activity details", () => {
  beforeEach(() => {
    rpcMock.mockReset();
    rpcMock.mockImplementation(async (name: string) => {
      if (name === "admin_list_users") return {
        data: {
          total_users: 42,
          users: [{
            user_id: "user-1", full_name: "Amaya Perera", email: "amaya@example.com", role: "buyer",
            email_confirmed: true, account_created_at: "2026-12-01T10:00:00Z", last_sign_in_at: null,
            suspended: false, suspension_reason: null, warning_count: 0,
          }],
        },
        error: null,
      };
      if (name === "admin_search_users") return {
        data: [{
          user_id: "user-1", full_name: "Amaya Perera", email: "amaya@example.com", role: "buyer",
          email_confirmed: true, account_created_at: "2026-12-01T10:00:00Z", last_sign_in_at: null,
          suspended: false, suspension_reason: null, warning_count: 0,
        }],
        error: null,
      };
      if (name === "admin_get_user_details") return { data: profileDetails, error: null };
      if (name === "admin_list_user_moderation_actions") return { data: [], error: null };
      throw new Error(`Unexpected RPC ${name}`);
    });
  });

  it("shows the total registered-user count and a default user list, then paginates", async () => {
    const user = userEvent.setup();
    render(<AdminDashboard section="Users" onSection={vi.fn()} />);

    expect(await screen.findByText("42")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /Amaya Perera/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next page" }));

    await waitFor(() => expect(rpcMock).toHaveBeenCalledWith("admin_list_users", { p_limit: 25, p_offset: 25 }));
  });

  it("shows private profile fields, listings, counterparty and completed exchange details after selection", async () => {
    const user = userEvent.setup();
    render(<AdminDashboard section="Users" onSection={vi.fn()} />);

    expect(await screen.findByText("42")).toBeInTheDocument();
    await screen.findByRole("button", { name: /Amaya Perera/ });
    await user.type(screen.getByLabelText("Name or email"), "Amaya");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await user.click(await screen.findByRole("button", { name: /Amaya Perera/ }));

    expect(await screen.findByText("+94712345678")).toBeInTheDocument();
    expect(screen.getByText("2002")).toBeInTheDocument();
    expect(screen.getByText("Faculty of Computing")).toBeInTheDocument();
    expect(screen.getByText("CINEC-2026-001")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Listings (1)" })).toBeInTheDocument();
    expect(screen.getByText("Study calculator")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Requests & completed activity (1)" })).toBeInTheDocument();
    expect(screen.getByText("Completed activity")).toBeInTheDocument();
    expect(screen.getByText("Course textbook")).toBeInTheDocument();
    expect(screen.getByText(/Kasun Dissanayake/)).toBeInTheDocument();
    expect(screen.getByText(/Rs\. 1,200/)).toBeInTheDocument();
    expect(screen.getByText(/Vikka does not collect or confirm payments/)).toBeInTheDocument();

    await waitFor(() => expect(rpcMock).toHaveBeenCalledWith("admin_get_user_details", { p_user_id: "user-1" }));
  });
});
