import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { RentalAgreementPanel } from "./RentalAgreementPanel";
import { RENTAL_AGREEMENT_CLAUSES, RENTAL_AGREEMENT_VERSION } from "../lib/rental-agreement";

it("keeps request consent compact with an unchecked checkbox and separate terms tab", async () => {
  const onChange = vi.fn();
  const { container } = render(<RentalAgreementPanel compact agreement={{ version: RENTAL_AGREEMENT_VERSION, clauses: RENTAL_AGREEMENT_CLAUSES, item: "Camera", pickup_date: "2026-12-10", return_date: "2026-12-12", guarantee: null, daily_price: 500, total: 1000 }} checked={false} onChange={onChange} />);
  expect(container.querySelector("ol")).toBeNull();
  expect(container.querySelector("dl")).toBeNull();
  const link = screen.getByRole("link", { name: /Read Rental Agreement/ });
  expect(link).toHaveAttribute("href", "/rental-agreement.html");
  expect(link).toHaveAttribute("target", "_blank");
  const checkbox = screen.getByRole("checkbox");
  expect(checkbox).not.toBeChecked();
  await userEvent.click(checkbox);
  expect(onChange).toHaveBeenCalledWith(true);
});
