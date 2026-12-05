import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RequestsService, RequestRecord } from "../services/requests";
const { getUser } = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock("../lib/supabase", () => ({ supabase: { auth: { getUser } } }));
import { LiveRequests } from "./LiveRequests";
const request = { id: "r1", listingId: "l1", listingTitle: "Camera", requesterId: "buyer", ownerId: "owner", requestType: "rent", status: "pending", rentalAgreement: { version: "rental-v1", clauses: ["Return the item on time."], item: "Camera", pickup_date: "2026-12-10", return_date: "2026-12-12", guarantee: "Visual check", daily_price: 100, total: 200 }, agreedPrice: null, ownerHandoverConfirmedAt: null, requesterHandoverConfirmedAt: null, decidedAt: null } as RequestRecord;
function service(row = request) {
  return { fetchSentRequests: vi.fn().mockResolvedValue({ data: [row], error: null }), fetchReceivedRequests: vi.fn().mockResolvedValue({ data: [row], error: null }), fetchAllRequests: vi.fn().mockResolvedValue({ data: [row], error: null }), respondToRequest: vi.fn().mockResolvedValue({ data: { id: row.id, status: "accepted" }, error: null }), fetchContactDetails: vi.fn(), cancelRequest: vi.fn() };
}
beforeEach(() => { getUser.mockResolvedValue({ data: { user: { id: "owner" } }, error: null }); });
describe("Live request dashboards", () => {
  it("lets the owner accept, then reloads confirmed status", async () => {
    const api = service(); render(<LiveRequests section="Requests Received" service={api as unknown as RequestsService} />);
    expect(await screen.findByRole("button", { name: "Accept request" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /responsibilities as the owner/ }));
    fireEvent.click(screen.getByRole("button", { name: "Accept request" }));
    await waitFor(() => expect(api.respondToRequest).toHaveBeenCalledWith("r1", "accepted", undefined, true));
    await waitFor(() => expect(api.fetchReceivedRequests).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("status")).toHaveTextContent("Saved");
  });
  it("never reports success on failed acceptance", async () => {
    const api = service(); api.respondToRequest.mockResolvedValue({ data: null, error: { message: "Dates already booked" } } as never);
    render(<LiveRequests section="Requests Received" service={api as unknown as RequestsService} />);
    expect(await screen.findByRole("button", { name: "Accept request" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /responsibilities as the owner/ }));
    fireEvent.click(screen.getByRole("button", { name: "Accept request" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Dates already booked");
    expect(screen.queryByText(/Saved\./)).not.toBeInTheDocument();
  });
  it("does not offer acceptance or contact disclosure to a pending requester", async () => {
    getUser.mockResolvedValue({ data: { user: { id: "buyer" } }, error: null });
    const api = service(); render(<LiveRequests section="Requests Sent" service={api as unknown as RequestsService} />);
    await screen.findByRole("heading", { name: "Camera" });
    expect(screen.queryByRole("button", { name: "Accept request" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show contact details" })).not.toBeInTheDocument();
    expect(api.fetchContactDetails).not.toHaveBeenCalled();
  });
  it("offers contact retrieval only after acceptance", async () => {
    const api = service({ ...request, status: "accepted", decidedAt: new Date().toISOString() });
    render(<LiveRequests section="Requests Received" service={api as unknown as RequestsService} />);
    expect(await screen.findByRole("button", { name: "Show contact details" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept request" })).not.toBeInTheDocument();
  });
  it("reports a load failure instead of showing prototype requests", async () => {
    const api = service(); api.fetchReceivedRequests.mockRejectedValue(new Error("offline"));
    render(<LiveRequests section="Requests Received" service={api as unknown as RequestsService} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
    expect(screen.queryByText("Camera")).not.toBeInTheDocument();
  });
});
