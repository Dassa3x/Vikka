import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RequestsService, RequestRecord } from "../services/requests";
const { getUser } = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock("../lib/supabase", () => ({ supabase: { auth: { getUser } } }));
vi.mock("./CommunityFeatures", () => ({ RequestAftercare: () => null }));
import { LiveRequests } from "./LiveRequests";
const request = { id: "r1", listingId: "l1", listingTitle: "Camera", requesterId: "buyer", ownerId: "owner", requestType: "rent", status: "pending", rentalAgreement: { version: "rental-v1", clauses: ["Return the item on time."], item: "Camera", pickup_date: "2026-12-10", return_date: "2026-12-12", guarantee: "Visual check", daily_price: 100, total: 200 }, agreedPrice: null, ownerHandoverConfirmedAt: null, requesterHandoverConfirmedAt: null, decidedAt: null } as RequestRecord;
function service(row = request) {
  return { fetchSentRequests: vi.fn().mockResolvedValue({ data: [row], error: null }), fetchReceivedRequests: vi.fn().mockResolvedValue({ data: [row], error: null }), fetchAllRequests: vi.fn().mockResolvedValue({ data: [row], error: null }), respondToRequest: vi.fn().mockResolvedValue({ data: { id: row.id, status: "accepted" }, error: null }), fetchContactDetails: vi.fn(), cancelRequest: vi.fn(), retryRequestEmail: vi.fn().mockResolvedValue({ data: { status: "sent" }, error: null }) };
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
  it("offers a retry when the saved cancellation email could not be sent", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const api = service({ ...request, status: "accepted", decidedAt: new Date().toISOString() });
    api.cancelRequest.mockResolvedValue({
      data: { id: "r1", status: "cancelled", emailDelivery: { status: "failed" } },
      error: null,
    } as never);
    api.retryRequestEmail.mockResolvedValue({ data: { status: "sent" }, error: null } as never);
    render(<LiveRequests section="Requests Received" service={api as unknown as RequestsService} />);

    fireEvent.click(await screen.findByRole("button", { name: "Cancel request" }));
    await waitFor(() => expect(api.cancelRequest).toHaveBeenCalledWith("r1", undefined));
    expect(await screen.findByRole("button", { name: "Retry cancellation email" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry cancellation email" }));

    await waitFor(() => expect(api.retryRequestEmail).toHaveBeenCalledWith("r1", "request_cancelled"));
    expect(screen.getByRole("status")).toHaveTextContent(/confirmation email was sent/i);
    confirm.mockRestore();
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

it.each(["sell", "exchange", "donate"] as const)("accepts a %s request without a rental checkbox", async requestType => {
  const api = service({ ...request, requestType, rentalAgreement: null });
  render(<LiveRequests section="Requests Received" service={api as unknown as RequestsService} />);
  const accept = await screen.findByRole("button", { name: "Accept request" });
  expect(accept).toBeEnabled();
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  fireEvent.click(accept);
  await waitFor(() => expect(api.respondToRequest).toHaveBeenCalledWith("r1", "accepted", undefined, false));
});

it.each(["rent", "sell", "exchange", "donate"] as const)("requires physical confirmation before %s handover", async requestType => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const api = { ...service({ ...request, requestType, status: "accepted" }), confirmHandover: vi.fn().mockResolvedValue({ data: { id: "r1", status: "accepted" }, error: null }) };
  render(<LiveRequests section="Requests Received" service={api as unknown as RequestsService} />);
  const button = await screen.findByRole("button", { name: "Confirm physical handover" });
  fireEvent.click(button);
  expect(api.confirmHandover).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  fireEvent.click(button);
  await waitFor(() => expect(api.confirmHandover).toHaveBeenCalledWith("r1"));
  await screen.findByRole("status");
  confirm.mockRestore();
});

it("prevents owner return confirmation before customer reports return", async () => {
  const api = service({ ...request, status: "handed_over", requesterReturnConfirmedAt: null, ownerReturnConfirmedAt: null });
  render(<LiveRequests section="Requests Received" service={api as unknown as RequestsService} />);
  expect(await screen.findByRole("button", { name: "Confirm returned item received" })).toBeDisabled();
});

it.each(["owner", "buyer"])("allows %s to confirm their rental return step", async userId => {
  getUser.mockResolvedValue({ data: { user: { id: userId } }, error: null });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const api = { ...service({ ...request, status: "handed_over", requesterReturnConfirmedAt: userId === "owner" ? new Date().toISOString() : null, ownerReturnConfirmedAt: null }), confirmReturn: vi.fn().mockResolvedValue({ data: { id: "r1", status: "handed_over" }, error: null }) };
  render(<LiveRequests section={userId === "owner" ? "Requests Received" : "Requests Sent"} service={api as unknown as RequestsService} />);
  fireEvent.click(await screen.findByRole("button", { name: userId === "owner" ? "Confirm returned item received" : "I returned the item" }));
  await waitFor(() => expect(api.confirmReturn).toHaveBeenCalledWith("r1"));
  await screen.findByRole("status");
  confirm.mockRestore();
});

it.each(["sell", "exchange", "donate"] as const)("does not offer rental return actions for %s", async requestType => {
  const api = service({ ...request, requestType, status: "completed" });
  render(<LiveRequests section="Requests Received" service={api as unknown as RequestsService} />);
  await screen.findByRole("heading", { name: "Camera" });
  expect(screen.queryByRole("button", { name: /returned/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Confirm physical handover" })).not.toBeInTheDocument();
});
