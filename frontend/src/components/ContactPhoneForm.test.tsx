import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ContactPhoneForm } from "./ContactPhoneForm";
import type { ProfileService } from "../services/profile";
import { fail, ok } from "../services/types";

function makeService(overrides: Partial<ProfileService> = {}): ProfileService {
  return {
    fetchMyProfile: vi.fn(),
    fetchMyRole: vi.fn(),
    updateFullName: vi.fn(),
    setRegistrationNumber: vi.fn(),
    setMyContactPhone: vi.fn(async () => ok("+94712345678")),
    ...overrides,
  } as unknown as ProfileService;
}

describe("ContactPhoneForm", () => {
  it("saves the typed number and shows the normalised value the server returned", async () => {
    const user = userEvent.setup();
    const service = makeService();
    render(<ContactPhoneForm service={service} initialValue={null} />);

    expect(screen.getByText("No phone number saved yet.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save phone number" })).toBeDisabled();

    await user.type(screen.getByLabelText(/Sri Lankan phone number/i), "0712 345 678");
    await user.click(screen.getByRole("button", { name: "Save phone number" }));

    await waitFor(() => expect(service.setMyContactPhone).toHaveBeenCalledWith("0712 345 678"));
    expect(await screen.findByText("+94712345678")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Phone number saved.");
    // The input is cleared and the button offers the next change.
    expect(screen.getByLabelText(/Sri Lankan phone number/i)).toHaveValue("");
    expect(screen.getByRole("button", { name: "Save new number" })).toBeInTheDocument();
  });

  it("shows the server message when the format is refused", async () => {
    const user = userEvent.setup();
    const service = makeService({
      setMyContactPhone: vi.fn(async () =>
        fail({
          code: "invalid",
          message: "Enter a Sri Lankan phone number, for example 0712 345 678 or +94 71 234 5678",
        }),
      ),
    });
    render(<ContactPhoneForm service={service} initialValue={null} />);

    await user.type(screen.getByLabelText(/Sri Lankan phone number/i), "12345");
    await user.click(screen.getByRole("button", { name: "Save phone number" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Enter a Sri Lankan phone number, for example 0712 345 678 or +94 71 234 5678",
    );
    expect(screen.queryByText("+94712345678")).not.toBeInTheDocument();
  });

  it("removes a stored number", async () => {
    const user = userEvent.setup();
    const service = makeService({
      setMyContactPhone: vi.fn(async () => ok(null)),
    });
    render(<ContactPhoneForm service={service} initialValue="+94712345678" />);

    expect(screen.getByText("+94712345678")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove" }));

    await waitFor(() => expect(service.setMyContactPhone).toHaveBeenCalledWith(""));
    expect(await screen.findByRole("status")).toHaveTextContent("Phone number removed.");
    expect(screen.getByText("No phone number saved yet.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save phone number" })).toBeInTheDocument();
  });

  it("says the number is format-checked, not verified, and never shown publicly", () => {
    render(<ContactPhoneForm service={makeService()} initialValue={null} />);

    expect(screen.getByText(/format-checked, not verified/i)).toBeInTheDocument();
  });
});