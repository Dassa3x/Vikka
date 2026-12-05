import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ReportDialog } from "./ReportDialog";
import type { ReportsService } from "../services/reports";
import { fail, ok } from "../services/types";

function makeService(overrides: Partial<ReportsService> = {}): ReportsService {
  return {
    submitReport: vi.fn(async () => ok({ id: "report-1", status: "open" as const })),
    fetchReports: vi.fn(async () => ok([])),
    resolveReport: vi.fn(),
    ...overrides,
  };
}

const renderDialog = (service: ReportsService, loggedIn = true, onLogin = vi.fn()) => {
  render(
    <ReportDialog
      listingId="listing-1"
      listingTitle="Desk lamp"
      service={service}
      loggedIn={loggedIn}
      onLogin={onLogin}
      onClose={vi.fn()}
    />,
  );
  return { onLogin };
};

describe("ReportDialog", () => {
  it("asks a guest to log in and sends nothing", async () => {
    const service = makeService();
    const { onLogin } = renderDialog(service, false);

    expect(screen.getByText(/Log in to report a listing/i)).toBeTruthy();
    expect(screen.queryByLabelText(/Reason/i)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(onLogin).toHaveBeenCalledTimes(1);
    expect(service.submitReport).not.toHaveBeenCalled();
  });

  it("keeps the send button disabled until a reason is chosen", async () => {
    renderDialog(makeService());
    const send = screen.getByRole("button", { name: "Send report" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);

    await userEvent.selectOptions(screen.getByLabelText(/Reason/i), "misleading");
    expect(send.disabled).toBe(false);
  });

  it("sends the chosen reason and the description, then confirms", async () => {
    const service = makeService();
    renderDialog(service);

    await userEvent.selectOptions(screen.getByLabelText(/Reason/i), "prohibited");
    await userEvent.type(screen.getByLabelText(/Short description/i), "Not allowed on campus");
    await userEvent.click(screen.getByRole("button", { name: "Send report" }));

    await waitFor(() => expect(service.submitReport).toHaveBeenCalledTimes(1));
    expect(service.submitReport).toHaveBeenCalledWith("listing-1", "prohibited", "Not allowed on campus");
    expect(await screen.findByText(/Your report was sent/i)).toBeTruthy();
  });

  it("shows the server's refusal and does not claim the report was sent", async () => {
    const service = makeService({
      submitReport: vi.fn(async () =>
        fail({ code: "duplicate", message: "You already have an open report for this listing" }),
      ),
    });
    renderDialog(service);

    await userEvent.selectOptions(screen.getByLabelText(/Reason/i), "other");
    await userEvent.click(screen.getByRole("button", { name: "Send report" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("You already have an open report for this listing");
    expect(screen.queryByText(/Your report was sent/i)).toBeNull();
  });
});
it("recovers from a thrown report submission without false confirmation", async () => {
  const service = makeService({ submitReport: vi.fn().mockRejectedValue(new Error("private failure")) });
  renderDialog(service);
  await userEvent.selectOptions(screen.getByLabelText(/Reason/i), "misleading");
  await userEvent.click(screen.getByRole("button", { name: "Send report" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("could not be confirmed");
  expect(screen.getByRole("button", { name: "Send report" })).toBeEnabled();
  expect(screen.queryByText(/Your report was sent/)).not.toBeInTheDocument();
});
