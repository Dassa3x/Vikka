import { DEFAULT_RENTAL_GUARANTEES } from "../lib/guarantees";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RequestDialog } from "./RequestDialog";
import type { ListingSummary } from "../services/marketplace";
import type { RequestsService } from "../services/requests";
import { fail, ok } from "../services/types";

const rentListing: ListingSummary = {
  id: "listing-1",
  title: "Tripod",
  description: "",
  type: "rent",
  typeLabel: "Rent",
  price: 350,
  pricePeriod: "day",
  location: "CINEC Hostel",
  condition: "Good",
  categoryId: 1,
  categoryName: "Cameras & Accessories",
  status: "approved",
  sellerId: "seller-1",
  guaranteeOptions: [...DEFAULT_RENTAL_GUARANTEES],
  createdAt: new Date().toISOString(),
  rejectionReason: null,
  photos: [],
  photosFailed: false,
};

const sellListing: ListingSummary = { ...rentListing, id: "listing-2", type: "sell", typeLabel: "Sell", price: 4500, pricePeriod: null };

const sent = ok({
  id: "request-1",
  status: "pending" as const,
  overlapProtected: true,
  agreedPrice: null,
  rentalDays: null,
  cancellationPolicy: "24h_from_acceptance_before_handover",
});

function makeService(overrides: Partial<RequestsService> = {}): RequestsService {
  return {
    submitRequest: vi.fn(async () => sent),
    respondToRequest: vi.fn(),
    cancelRequest: vi.fn(),
    retryRequestEmail: vi.fn(async () => ok({ status: "sent" as const })),
    confirmHandover: vi.fn(),
    confirmReturn: vi.fn(),
    fetchContactDetails: vi.fn(),
    fetchBookedRanges: vi.fn(async () => ok([])),
    fetchSentRequests: vi.fn(async () => ok([])),
    fetchReceivedRequests: vi.fn(async () => ok([])),
    ...overrides,
  } as unknown as RequestsService;
}

const day = (offset: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date(Date.now() + offset * 86_400_000));

/** The accessible name the calendar gives a day button, e.g. "Saturday, 5 December 2026". */
const dayLabel = (dateStr: string) =>
  new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(`${dateStr}T00:00:00Z`));

/**
 * Clicks a day, navigating to later months when the day is not in the
 * visible one. The calendar opens on the current month and allows six.
 */
async function clickDay(user: ReturnType<typeof userEvent.setup>, dateStr: string) {
  const label = dayLabel(dateStr);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const button = screen.queryByRole("button", { name: label });
    if (button) {
      await user.click(button);
      return;
    }
    const next = screen.getByRole("button", { name: "Next month" });
    if ((next as HTMLButtonElement).disabled) throw new Error(`cannot reach ${dateStr} in the calendar`);
    await user.click(next);
  }
  throw new Error(`day ${dateStr} was not found in the calendar`);
}

describe("RequestDialog", () => {
  it("asks for rental dates and refuses to send without them", async () => {
    const user = userEvent.setup();
    const service = makeService();
    render(<RequestDialog listing={rentListing} service={service} onClose={() => {}} />);

    expect(screen.getByText(/Choose a pickup date, then a return date/)).toBeInTheDocument();
    const defaultOption = screen.queryByRole("radio", { name: DEFAULT_RENTAL_GUARANTEES[0] });
    if (defaultOption) await user.click(defaultOption);
    var consent = screen.queryByRole("checkbox", { name: /I have read and agree/ });
    if (consent && !(consent as HTMLInputElement).checked) await user.click(consent);
    await user.click(screen.getByRole("button", { name: "Send request" }));

    expect(screen.getByRole("alert")).toHaveTextContent(/pickup date and a return date/i);
    expect(service.submitRequest).not.toHaveBeenCalled();
  });

  it("restarts the selection when an earlier day is clicked as the return", async () => {
    const user = userEvent.setup();
    const service = makeService();
    render(<RequestDialog listing={rentListing} service={service} onClose={() => {}} />);

    await clickDay(user, day(4));
    await clickDay(user, day(2));

    expect(screen.getByText(new RegExp(`Pickup .*${new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(new Date(`${day(2)}T00:00:00`))}`))).toBeInTheDocument();
    expect(screen.getByText(/now choose a return date/)).toBeInTheDocument();

    const defaultOption = screen.queryByRole("radio", { name: DEFAULT_RENTAL_GUARANTEES[0] });
    if (defaultOption) await user.click(defaultOption);
    var consent = screen.queryByRole("checkbox", { name: /I have read and agree/ });
    if (consent && !(consent as HTMLInputElement).checked) await user.click(consent);
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/pickup date and a return date/i);
    expect(service.submitRequest).not.toHaveBeenCalled();
  });

  it("disables past days and booked days on the calendar", async () => {
    const user = userEvent.setup();
    const service = makeService({
      fetchBookedRanges: vi.fn(async () => ok([{ startDate: day(4), endDate: day(6) }])),
    });
    render(<RequestDialog listing={rentListing} service={service} onClose={() => {}} />);

    await waitFor(() => expect(screen.getByRole("button", { name: dayLabel(day(5)) })).toBeDisabled());
    // Yesterday is in the past and must be disabled too.
    const yesterday = day(-1);
    const yesterdayButton = screen.queryByRole("button", { name: dayLabel(yesterday) });
    if (yesterdayButton) expect(yesterdayButton).toBeDisabled();
  });

  it("shows the booked dates and refuses a range that crosses them", async () => {
    const user = userEvent.setup();
    const service = makeService({
      fetchBookedRanges: vi.fn(async () => ok([{ startDate: day(4), endDate: day(6) }])),
    });
    render(<RequestDialog listing={rentListing} service={service} onClose={() => {}} />);

    expect(await screen.findByText(/Already booked:/)).toBeInTheDocument();

    await clickDay(user, day(3));
    await clickDay(user, day(7));

    expect(screen.getByRole("alert")).toHaveTextContent(/already booked/i);
    expect(screen.getByText(/now choose a return date/)).toBeInTheDocument();

    const defaultOption = screen.queryByRole("radio", { name: DEFAULT_RENTAL_GUARANTEES[0] });
    if (defaultOption) await user.click(defaultOption);
    var consent = screen.queryByRole("checkbox", { name: /I have read and agree/ });
    if (consent && !(consent as HTMLInputElement).checked) await user.click(consent);
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(service.submitRequest).not.toHaveBeenCalled();
  });

  it("still allows dates that only touch the booking", async () => {
    const user = userEvent.setup();
    const service = makeService({
      fetchBookedRanges: vi.fn(async () => ok([{ startDate: day(4), endDate: day(6) }])),
    });
    render(<RequestDialog listing={rentListing} service={service} onClose={() => {}} />);

    await clickDay(user, day(7));
    await clickDay(user, day(9));
    const defaultOption = screen.queryByRole("radio", { name: DEFAULT_RENTAL_GUARANTEES[0] });
    if (defaultOption) await user.click(defaultOption);
    var consent = screen.queryByRole("checkbox", { name: /I have read and agree/ });
    if (consent && !(consent as HTMLInputElement).checked) await user.click(consent);
    await user.click(screen.getByRole("button", { name: "Send request" }));

    await waitFor(() =>
      expect(service.submitRequest).toHaveBeenCalledWith("listing-1", expect.objectContaining({
        startDate: day(7),
        endDate: day(9),
        message: "",
        selectedGuarantee: DEFAULT_RENTAL_GUARANTEES[0],
        agreementAccepted: true, agreementVersion: "rental-v2",
      })),
    );
  });

  it("refuses a range longer than the rental limit", async () => {
    const user = userEvent.setup();
    const service = makeService();
    render(<RequestDialog listing={rentListing} service={service} onClose={() => {}} />);

    await clickDay(user, day(1));
    await clickDay(user, day(20));

    expect(screen.getByRole("alert")).toHaveTextContent(/limited to 14 days/i);
    const defaultOption = screen.queryByRole("radio", { name: DEFAULT_RENTAL_GUARANTEES[0] });
    if (defaultOption) await user.click(defaultOption);
    var consent = screen.queryByRole("checkbox", { name: /I have read and agree/ });
    if (consent && !(consent as HTMLInputElement).checked) await user.click(consent);
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(service.submitRequest).not.toHaveBeenCalled();
  });

  it("shows the live total while the range is chosen", async () => {
    const user = userEvent.setup();
    const service = makeService();
    render(<RequestDialog listing={rentListing} service={service} onClose={() => {}} />);

    await clickDay(user, day(2));
    expect(document.querySelector(".rental-total")).not.toBeInTheDocument();

    await clickDay(user, day(4));
    const totalLine = screen.getByText((_content, element) => element?.classList.contains("rental-total") ?? false);
    expect(totalLine).toHaveTextContent("Rs. 700 total · 2 days at Rs. 350 / day");
  });

  it("warns when the booked dates cannot be loaded", async () => {
    const service = makeService({
      fetchBookedRanges: vi.fn(async () => fail({ code: "network", message: "offline" })),
    });
    render(<RequestDialog listing={rentListing} service={service} onClose={() => {}} />);

    expect(await screen.findByText(/booked dates could not be loaded/i)).toBeInTheDocument();
  });

  it("sends a valid rental request and shows success only after the server accepts", async () => {
    const user = userEvent.setup();
    const service = makeService();
    render(<RequestDialog listing={rentListing} service={service} onClose={() => {}} />);

    await clickDay(user, day(2));
    await clickDay(user, day(4));
    await user.type(screen.getByLabelText(/Message to the owner/), "Can I collect after lectures?");
    const defaultOption = screen.queryByRole("radio", { name: DEFAULT_RENTAL_GUARANTEES[0] });
    if (defaultOption) await user.click(defaultOption);
    var consent = screen.queryByRole("checkbox", { name: /I have read and agree/ });
    if (consent && !(consent as HTMLInputElement).checked) await user.click(consent);
    await user.click(screen.getByRole("button", { name: "Send request" }));

    await waitFor(() =>
      expect(service.submitRequest).toHaveBeenCalledWith("listing-1", expect.objectContaining({
        startDate: day(2),
        endDate: day(4),
        message: "Can I collect after lectures?",
        selectedGuarantee: DEFAULT_RENTAL_GUARANTEES[0],
        agreementAccepted: true, agreementVersion: "rental-v2",
      })),
    );
    expect(await screen.findByRole("heading", { name: "Request sent" })).toBeInTheDocument();
    expect(screen.getByText(/requested, not reserved/i)).toBeInTheDocument();
    expect(screen.getByText(/reserved for you when the owner accepts/i)).toBeInTheDocument();
  });

  it("offers an email retry after a saved request confirmation could not be sent", async () => {
    const user = userEvent.setup();
    const service = makeService({
      submitRequest: vi.fn(async () => ok({
        id: "request-1",
        status: "pending" as const,
        overlapProtected: true,
        agreedPrice: null,
        rentalDays: null,
        cancellationPolicy: "24h_from_acceptance_before_handover",
        emailDelivery: { status: "failed" as const },
      })),
      retryRequestEmail: vi.fn(async () => ok({ status: "sent" as const })),
    });
    render(<RequestDialog listing={sellListing} service={service} onClose={() => {}} />);

    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByRole("heading", { name: "Request sent" })).toBeInTheDocument();
    expect(screen.getByText(/couldn’t send the confirmation email/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry confirmation email" }));

    await waitFor(() => expect(service.retryRequestEmail).toHaveBeenCalledWith("request-1", "request_submitted"));
    expect(await screen.findByText(/confirmation email was sent to the requester’s account email/i)).toBeInTheDocument();
  });

  it("does not ask for dates on a sale and shows the server error", async () => {
    const user = userEvent.setup();
    const service = makeService({
      submitRequest: vi.fn(async () =>
        fail({ code: "permission_denied", message: "You cannot request your own listing" }),
      ),
    });
    render(<RequestDialog listing={sellListing} service={service} onClose={() => {}} />);

    expect(screen.queryByText(/Choose a pickup date/)).not.toBeInTheDocument();
    expect(service.fetchBookedRanges).not.toHaveBeenCalled();
    const defaultOption = screen.queryByRole("radio", { name: DEFAULT_RENTAL_GUARANTEES[0] });
    if (defaultOption) await user.click(defaultOption);
    var consent = screen.queryByRole("checkbox", { name: /I have read and agree/ });
    if (consent && !(consent as HTMLInputElement).checked) await user.click(consent);
    await user.click(screen.getByRole("button", { name: "Send request" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("You cannot request your own listing");
    expect(screen.queryByRole("heading", { name: "Request sent" })).not.toBeInTheDocument();
  });
});

it("requires an offered guarantee and submits the selected option", async () => {
  const user = userEvent.setup(); const service = makeService();
  render(<RequestDialog listing={{ ...rentListing, guaranteeOptions: ["Show NIC at handover", "Sign handover acknowledgement"] }} service={service} onClose={() => {}} />);
  await clickDay(user, day(2)); await clickDay(user, day(4));
  var consent = screen.queryByRole("checkbox", { name: /I have read and agree/ });
    if (consent && !(consent as HTMLInputElement).checked) await user.click(consent);
    await user.click(screen.getByRole("button", { name: "Send request" }));
  expect(service.submitRequest).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toHaveTextContent("Choose a guarantee");
  await user.click(screen.getByRole("radio", { name: "Sign handover acknowledgement" }));
  var consent = screen.queryByRole("checkbox", { name: /I have read and agree/ });
    if (consent && !(consent as HTMLInputElement).checked) await user.click(consent);
    await user.click(screen.getByRole("button", { name: "Send request" }));
  await waitFor(() => expect(service.submitRequest).toHaveBeenCalledWith("listing-1", expect.objectContaining({ selectedGuarantee: "Sign handover acknowledgement" })));
});


it("requires fresh agreement after changing the rental dates", async () => {
  const user = userEvent.setup(); const service = makeService();
  render(<RequestDialog listing={rentListing} service={service} onClose={() => {}} />);
  const send = screen.getByRole("button", { name: "Send request" });
  const consent = screen.getByRole("checkbox", { name: /I have read and agree/ });
  expect(consent).not.toBeChecked(); expect(send).toBeDisabled();
  await clickDay(user, day(2)); await clickDay(user, day(4));
  await user.click(consent); expect(send).toBeEnabled();
  await clickDay(user, day(6));
  expect(consent).not.toBeChecked(); expect(send).toBeDisabled();
  expect(service.submitRequest).not.toHaveBeenCalled();
});

it("resets agreement when the selected guarantee changes", async () => {
  const user = userEvent.setup(); const service = makeService();
  render(<RequestDialog listing={{ ...rentListing, guaranteeOptions: ["Visual check only", "Temporary custody of NIC"] }} service={service} onClose={() => {}} />);
  await user.click(screen.getByRole("radio", { name: "Visual check only" }));
  const consent = screen.getByRole("checkbox", { name: /I have read and agree/ });
  await user.click(consent);
  await user.click(screen.getByRole("radio", { name: "Temporary custody of NIC" }));
  expect(consent).not.toBeChecked();
});

it.each(["sell", "exchange", "donate"] as const)("submits %s without rental-only dates, guarantees or consent", async type => {
  const user = userEvent.setup();
  const service = makeService();
  render(<RequestDialog listing={{ ...sellListing, type, typeLabel: type }} service={service} onClose={() => {}} />);
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Next month" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Send request" }));
  await screen.findByRole("heading", { name: "Request sent" });
  expect(service.submitRequest).toHaveBeenCalledWith("listing-2", expect.objectContaining({ startDate: null, endDate: null, selectedGuarantee: null, agreementAccepted: false, agreementVersion: null, agreementDetails: null }));
  expect(service.fetchBookedRanges).not.toHaveBeenCalled();
});

it("lets renters choose a guarantee by clicking its text label", async () => {
  const user = userEvent.setup();
  render(<RequestDialog listing={{ ...rentListing, guaranteeOptions: ["Visual check only"] }} service={makeService()} onClose={() => {}} />);
  const radio = screen.getByRole("radio", { name: "Visual check only" });
  expect(radio).not.toBeChecked();
  await user.click(screen.getByText("Visual check only"));
  expect(radio).toBeChecked();
});

it("allows a rental request when the owner removed every guarantee option", async () => {
  const user = userEvent.setup(); const service = makeService();
  render(<RequestDialog listing={{ ...rentListing, guaranteeOptions: [] }} service={service} onClose={() => {}} />);
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  expect(screen.getByText("The owner has not required a guarantee for this listing.")).toBeInTheDocument();
  await clickDay(user, day(2)); await clickDay(user, day(4));
  await user.click(screen.getByRole("checkbox", { name: /I have read and agree/ }));
  await user.click(screen.getByRole("button", { name: "Send request" }));
  await screen.findByRole("heading", { name: "Request sent" });
  expect(service.submitRequest).toHaveBeenCalledWith("listing-1", expect.objectContaining({ selectedGuarantee: null }));
});

it("recovers from a rejected submit promise without claiming success", async () => {
  const user = userEvent.setup(); const service = makeService({ submitRequest: vi.fn().mockRejectedValue(new Error("internal failure")) });
  render(<RequestDialog listing={sellListing} service={service} onClose={() => {}} />);
  await user.click(screen.getByRole("button", { name: "Send request" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("could not be confirmed");
  expect(screen.getByRole("button", { name: "Send request" })).toBeEnabled();
  expect(screen.queryByRole("heading", { name: "Request sent" })).not.toBeInTheDocument();
});
it("locks same-tick form submissions until the service resolves", async () => {
  const service = makeService(); let resolve!: (value: typeof sent) => void;
  vi.mocked(service.submitRequest).mockImplementation(() => new Promise(r => { resolve = r; }));
  render(<RequestDialog listing={sellListing} service={service} onClose={() => {}} />);
  const form = screen.getByRole("button", { name: "Send request" }).closest("form")!;
  await act(async () => { fireEvent.submit(form); fireEvent.submit(form); });
  expect(service.submitRequest).toHaveBeenCalledTimes(1);
  await act(async () => resolve(sent));
  await screen.findByRole("heading", { name: "Request sent" });
});
