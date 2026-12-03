import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RegistrationNumberForm } from "./RegistrationNumberForm";
import type { ProfileService } from "../services/profile";
import { fail, ok } from "../services/types";

function makeService(overrides: Partial<ProfileService> = {}): ProfileService {
  return {
    fetchMyProfile: vi.fn(),
    fetchMyRole: vi.fn(),
    updateFullName: vi.fn(),
    setRegistrationNumber: vi.fn(async () => ok("CIN/2023/0042")),
    ...overrides,
  } as unknown as ProfileService;
}

describe("RegistrationNumberForm", () => {
  it("stores the number once and then shows it read-only", async () => {
    const user = userEvent.setup();
    const service = makeService();
    render(<RegistrationNumberForm service={service} initialValue={null} />);

    await user.type(screen.getByLabelText(/registration number/i), " cin/2023/0042 ");
    await user.click(screen.getByRole("button", { name: "Save registration number" }));

    await waitFor(() => expect(service.setRegistrationNumber).toHaveBeenCalledWith(" cin/2023/0042 "));
    expect(await screen.findByText("CIN/2023/0042")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save registration number" })).not.toBeInTheDocument();
  });

  it("shows the server message when the number is refused", async () => {
    const user = userEvent.setup();
    const service = makeService({
      setRegistrationNumber: vi.fn(async () =>
        fail({ code: "duplicate", message: "This registration number is already registered" }),
      ),
    });
    render(<RegistrationNumberForm service={service} initialValue={null} />);

    await user.type(screen.getByLabelText(/registration number/i), "CIN/2023/0042");
    await user.click(screen.getByRole("button", { name: "Save registration number" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("This registration number is already registered");
  });

  it("shows an already stored number without an input", () => {
    render(<RegistrationNumberForm service={makeService()} initialValue="CIN/2023/0042" />);

    expect(screen.getByText("CIN/2023/0042")).toBeInTheDocument();
    expect(screen.queryByLabelText(/registration number/i)).not.toBeInTheDocument();
  });
});
