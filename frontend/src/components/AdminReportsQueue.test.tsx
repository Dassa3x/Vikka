import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AdminReportsQueue } from "./AdminReportsQueue";
import type { ListingReport, ListingReportEvidence, ReportsService } from "../services/reports";
import { ok } from "../services/types";

const report: ListingReport = {
  id: "report-1",
  listingId: "listing-1",
  listingTitle: "Digital Multimeter",
  listingStatus: "approved",
  sellerId: "seller-1",
  sellerName: "Seller A",
  reporterId: "reporter-1",
  reporterName: "Reporter One",
  reason: "misleading",
  details: "No clear photo of the item.",
  status: "open",
  createdAt: "2026-12-03T08:00:00Z",
  resolvedAt: null,
  resolvedBy: null,
  resolutionNote: null,
  listingDeleted: false,
  deletionReason: null,
  photoCleanupComplete: false,
};

const evidence: ListingReportEvidence = {
  listingId: "listing-1",
  title: "Digital Multimeter",
  status: "approved",
  sellerId: "seller-1",
  sellerName: "Seller A",
  description: "Working digital multimeter.",
  listingType: "sell",
  price: 2500,
  pricePeriod: null,
  location: "Malabe",
  condition: "Good",
  categoryName: "Electronics",
  createdAt: "2026-12-01T08:00:00Z",
  photoCount: 0,
  photos: [],
  photosFailed: false,
  photoError: null,
  deleted: false,
};

function makeService(overrides: Partial<ReportsService> = {}): ReportsService {
  return {
    submitReport: vi.fn(async () => ok({ id: "report-1", status: "open" as const })),
    submitAccountReport: vi.fn(async () => ok({ id: "account-report-1", status: "open" as const })),
    fetchReports: vi.fn(async () => ok([report])),
    resolveReport: vi.fn(async () => ok({ id: "report-1", status: "resolved" as const })),
    fetchReportEvidence: vi.fn(async () => ok(evidence)),
    returnListingForEdits: vi.fn(async () => ok({ listingId: "listing-1", status: "rejected", reason: "Add photos" })),
    deleteReportedListing: vi.fn(async () => ok({ listingId: "listing-1", deleted: true as const, photoCleanupComplete: true })),
    retryReportedListingPhotoCleanup: vi.fn(async () => ok({ listingId: "listing-1", deleted: true as const, photoCleanupComplete: true })),
    ...overrides,
  };
}

describe("AdminReportsQueue", () => {
  it("opens report evidence and clearly distinguishes missing photos", async () => {
    const service = makeService();
    render(<AdminReportsQueue service={service} />);

    await userEvent.click(await screen.findByRole("button", { name: "Review listing & evidence" }));
    expect(await screen.findByText("No photos were uploaded for this listing.")).toBeInTheDocument();
    const evidenceRegion = screen.getByRole("region", { name: "Listing details and evidence" });
    expect(evidenceRegion.querySelector(".admin-report-evidence-grid")).not.toBeNull();
    expect(screen.getByText("Working digital multimeter.")).toBeInTheDocument();
    expect(service.fetchReportEvidence).toHaveBeenCalledWith("report-1");
    expect(screen.getByText(/Reported by:/).parentElement).toHaveTextContent("Reporter One");
  });

  it("unpublishes and requests a missing-photo correction without closing the report", async () => {
    const service = makeService();
    render(<AdminReportsQueue service={service} />);

    await userEvent.click(await screen.findByRole("button", { name: "Review listing & evidence" }));
    await screen.findByText("No photos were uploaded for this listing.");
    await userEvent.click(screen.getByRole("button", { name: "Take out of public view & request edits" }));
    await userEvent.click(screen.getByRole("button", { name: "Use missing-photo correction reason" }));
    const reason = screen.getByLabelText(/What must the seller fix/);
    expect(reason).toHaveValue("Add clear, recent photos of the actual item before resubmitting for approval.");
    await userEvent.click(screen.getByRole("button", { name: "Unpublish & send correction request" }));

    expect(service.returnListingForEdits).toHaveBeenCalledWith(
      "report-1",
      "Add clear, recent photos of the actual item before resubmitting for approval.",
    );
    expect(await screen.findByRole("status")).toHaveTextContent("out of public view");
    expect(service.resolveReport).not.toHaveBeenCalled();
  });

  it("retries only photo cleanup for an already-deleted listing", async () => {
    const service = makeService({
      fetchReports: vi.fn(async () => ok([{
        ...report,
        listingDeleted: true,
        deletionReason: "Policy violation",
        photoCleanupComplete: false,
      }])),
    });
    render(<AdminReportsQueue service={service} />);

    await userEvent.click(await screen.findByRole("button", { name: "Retry photo cleanup" }));

    expect(service.retryReportedListingPhotoCleanup).toHaveBeenCalledWith("report-1");
    expect(service.deleteReportedListing).not.toHaveBeenCalled();
    expect(await screen.findByRole("status")).toHaveTextContent("photo cleanup is complete");
  });

  it("requires a reason and a typed DELETE confirmation before permanent deletion", async () => {
    const service = makeService();
    render(<AdminReportsQueue service={service} />);

    await userEvent.click(await screen.findByRole("button", { name: "Permanently delete…" }));
    const reason = screen.getByLabelText(/Reason for permanent deletion/);
    const confirmation = screen.getByLabelText(/Type DELETE to confirm/);
    const remove = screen.getByRole("button", { name: "Confirm permanent deletion" });
    expect(remove).toBeDisabled();

    await userEvent.type(reason, "Prohibited item confirmed.");
    expect(remove).toBeDisabled();
    await userEvent.type(confirmation, "DELETE");
    expect(remove).toBeEnabled();
    await userEvent.click(remove);

    expect(service.deleteReportedListing).toHaveBeenCalledWith("report-1", "Prohibited item confirmed.");
    expect(await screen.findByRole("status")).toHaveTextContent("permanently deleted");
    expect(service.resolveReport).not.toHaveBeenCalled();
  });
});
