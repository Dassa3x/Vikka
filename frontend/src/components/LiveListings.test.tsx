import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DEFAULT_RENTAL_GUARANTEES } from "../lib/guarantees";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), upload: vi.fn(), quote: vi.fn(), submit: vi.fn(), pay: vi.fn(), withdraw: vi.fn(), categories: vi.fn(), browse: vi.fn(), detail: vi.fn(), own: vi.fn(), fetchOwnListing: vi.fn(), fetchOwnListingPhotos: vi.fn(), removePhoto: vi.fn() }));
vi.mock("../lib/supabase", () => ({ supabase: {} }));
vi.mock("../services/listings", async importOriginal => ({ ...await importOriginal<object>(), createListingsService: () => ({ createDraftListing: mocks.create, updateOwnListing: mocks.update, uploadListingPhotos: mocks.upload, fetchListingFeeQuote: mocks.quote, submitListingForReview: mocks.submit, createListingFeeCheckout: mocks.pay, withdrawListing: mocks.withdraw, fetchOwnListings: mocks.own, fetchOwnListing: mocks.fetchOwnListing, fetchOwnListingPhotos: mocks.fetchOwnListingPhotos, removeListingPhoto: mocks.removePhoto }) }));
vi.mock("../services/marketplace", async importOriginal => ({ ...await importOriginal<object>(), createMarketplaceService: () => ({ fetchCategories: mocks.categories, fetchApprovedListings: mocks.browse, fetchListingById: mocks.detail }) }));
import { MarketplaceCard, ListingThumbnail, LiveListingForm, LiveDetail, LiveOwnListings, LiveBrowse } from "./LiveListings";
const row = { id: "test-listing", title: "Camera", status: "pending", description: "Working camera with battery", location: "Malabe", listing_type: "sell", price: 100, price_period: null, estimated_item_value: null, listing_fee_amount: 0, listing_fee_status: "free_reserved" };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.categories.mockResolvedValue({ data: [{ id: 6, name: "Cameras" }], error: null });
  mocks.browse.mockResolvedValue({ data: { listings: [], categories: [], total: 0, page: 1, pageSize: 12, photoError: null }, error: null });
  mocks.create.mockResolvedValue({ data: row, error: null });
  mocks.update.mockResolvedValue({ data: row, error: null });
  mocks.upload.mockResolvedValue({ data: [], error: null });
  mocks.quote.mockResolvedValue({ data: { feeAmount: 0, feeBasis: 100, currency: "LKR", ratePercent: 0, benefit: "first_free", message: "First listing free — Rs. 0" }, error: null });
  mocks.submit.mockResolvedValue({ data: row, error: null });
  mocks.pay.mockResolvedValue({ data: { checkoutUrl: "https://payments.example/checkout" }, error: null });
  mocks.withdraw.mockResolvedValue({ data: null, error: null });
  mocks.fetchOwnListing.mockResolvedValue({ data: { listing: row, images: [] }, error: null });
  mocks.fetchOwnListingPhotos.mockResolvedValue({ data: { photos: {}, failedListingIds: [] }, error: null });
  mocks.removePhoto.mockResolvedValue({ data: { storageRemoved: true }, error: null });
});
async function fill() {
  render(<LiveListingForm close={vi.fn()} />);
  await screen.findByRole("option", { name: "Cameras" });
  fireEvent.change(screen.getByLabelText("Listing title"), { target: { value: "Camera" } });
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Working camera with battery" } });
  fireEvent.change(screen.getByLabelText("Category"), { target: { value: "6" } });
  fireEvent.change(screen.getByLabelText("Condition"), { target: { value: "Good" } });
  fireEvent.change(screen.getByLabelText("General area"), { target: { value: "Malabe" } });
  fireEvent.change(screen.getByLabelText("Rental rate (LKR per day)"), { target: { value: "100" } });
  await screen.findByRole("checkbox", { name: /I confirm the separate Vikka listing fee/ });
  fireEvent.click(screen.getByRole("checkbox", { name: /I confirm this item follows/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /I confirm the separate Vikka listing fee/ }));
}
describe("Live listing submission fee", () => {
  it("shows the first eligible listing as free without changing the Rs. 100 daily rate", async () => {
    await fill();
    expect(await screen.findByText("First listing free — Rs. 0")).toBeInTheDocument();
    expect(screen.getByText(/Fee basis: Rs\. 100 per day \(one-time fee/)).toBeInTheDocument();
    expect(screen.getByLabelText("Rental rate (LKR per day)")).toHaveValue(100);
    expect(screen.getByRole("checkbox", { name: /I confirm the separate Vikka listing fee/ })).toBeChecked();
  });
  it("shows a server-quoted Rs. 5 separate fee on a Rs. 100 basis", async () => {
    mocks.quote.mockResolvedValue({ data: { feeAmount: 5, feeBasis: 100, currency: "LKR", ratePercent: 5, benefit: "fee_due", message: "Pay after admin approval to publish." }, error: null });
    await fill();
    expect(await screen.findByText("Listing fee (5%) — Rs. 5")).toBeInTheDocument();
    expect(screen.getByLabelText("Rental rate (LKR per day)")).toHaveValue(100);
    expect(screen.queryByText("Rs. 95")).not.toBeInTheDocument();
  });
  it("requires fee confirmation before it can submit", async () => {
    render(<LiveListingForm close={vi.fn()} />);
    await screen.findByRole("option", { name: "Cameras" });
    fireEvent.change(screen.getByLabelText("Listing title"), { target: { value: "Camera" } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Working camera with battery" } });
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "6" } });
    fireEvent.change(screen.getByLabelText("Condition"), { target: { value: "Good" } });
    fireEvent.change(screen.getByLabelText("General area"), { target: { value: "Malabe" } });
    fireEvent.change(screen.getByLabelText("Rental rate (LKR per day)"), { target: { value: "100" } });
    await screen.findByText("First listing free — Rs. 0");
    fireEvent.click(screen.getByRole("checkbox", { name: /I confirm this item follows/ }));
    fireEvent.click(screen.getByRole("button", { name: "Submit for approval" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/confirm the current listing fee/i);
    expect(mocks.submit).not.toHaveBeenCalled();
  });
  it("confirms success only after save, upload and submission", async () => {
    await fill(); fireEvent.click(screen.getByRole("button", { name: "Submit for approval" }));
    await screen.findByRole("heading", { name: "Your listing is awaiting admin approval" });
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.upload).toHaveBeenCalledWith("test-listing", [], expect.any(Object));
    expect(mocks.submit).toHaveBeenCalledWith("test-listing", expect.objectContaining({ feeAmount: 0, feeBasis: 100 }));
  });
  it("does not submit or pretend success after photo failure; retry uses the existing draft", async () => {
    mocks.upload.mockResolvedValueOnce({ data: null, error: { message: "Upload failed" } });
    await fill(); fireEvent.click(screen.getByRole("button", { name: "Submit for approval" }));
    await screen.findByRole("alert"); expect(mocks.submit).not.toHaveBeenCalled();
    expect(screen.queryByText("Your listing is awaiting admin approval")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Submit for approval" }));
    await screen.findByText("Your listing is awaiting admin approval");
    expect(mocks.create).toHaveBeenCalledTimes(1); expect(mocks.update).toHaveBeenCalledTimes(1);
  });
  it("does not duplicate uploaded photos when submit fails", async () => {
    mocks.submit.mockResolvedValueOnce({ data: null, error: { message: "Try later" } });
    await fill(); fireEvent.click(screen.getByRole("button", { name: "Submit for approval" }));
    await screen.findByText("Try later");
    fireEvent.click(screen.getByRole("button", { name: "Submit for approval" }));
    await screen.findByText("Your listing is awaiting admin approval");
    expect(mocks.upload).toHaveBeenCalledTimes(1);
  });
  it("shows unavailable detail instead of a sample listing", async () => {
    mocks.detail.mockResolvedValue({ data: null, error: { message: "This listing is not available." } });
    render(<LiveDetail id="missing" back={vi.fn()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("not available");
    expect(screen.queryByText("Canon EOS 80D camera kit")).not.toBeInTheDocument();
  });
  it("shows the real rejection reason to the owner", async () => {
    mocks.own.mockResolvedValue({ data: { listings: [{ ...row, status: "rejected", rejection_reason: "Add a clearer description" }] }, error: null });
    render(<LiveOwnListings />);
    await waitFor(() => expect(screen.getByText("Review feedback: Add a clearer description")).toBeInTheDocument());
  });
  it("lets a seller add photos while editing a listing returned for corrections", async () => {
    const existing = {
      ...row,
      seller_id: "seller-1",
      status: "rejected",
      listing_type: "sell",
      category_id: 6,
      price: 2500,
      price_period: null,
      condition: "Good",
      rejection_reason: "Add clear photos",
      deactivated_at: null,
      guarantee_options: [],
      guarantee_options_explicit: true,
      pickup_location: null,
      created_at: "2026-12-03T08:00:00Z",
      updated_at: "2026-12-03T08:00:00Z",
    } as unknown as import("../services/listings").ListingRecord;
    render(<LiveListingForm existing={existing} close={vi.fn()} />);
    await screen.findByText("No photos are saved on this listing yet.");
    await screen.findByText("First listing free — Rs. 0");
    fireEvent.click(screen.getByRole("checkbox", { name: /I confirm the separate Vikka listing fee/ }));
    const photo = new File([new Uint8Array([1, 2, 3])], "multimeter.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByTestId("photo-input"), { target: { files: [photo] } });
    fireEvent.click(screen.getByRole("checkbox", { name: /I confirm this item follows/ }));
    fireEvent.click(screen.getByRole("button", { name: "Submit for approval" }));
    await screen.findByRole("heading", { name: "Your listing is awaiting admin approval" });
    expect(mocks.upload).toHaveBeenCalledWith("test-listing", [photo], expect.any(Object));
    expect(mocks.submit).toHaveBeenCalledWith("test-listing", expect.objectContaining({ feeAmount: 0, feeBasis: 100 }));
  });
});

it("lets the owner tick suggestions and add a custom option", async () => {
  await fill();
  const cinec = screen.getByRole("checkbox", { name: DEFAULT_RENTAL_GUARANTEES[0] });
  const nic = screen.getByRole("checkbox", { name: DEFAULT_RENTAL_GUARANTEES[1] });
  expect(cinec).toBeChecked();
  expect(nic).toBeChecked();

  fireEvent.click(cinec);
  expect(cinec).not.toBeChecked();
  expect(nic).toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "Add custom guarantee" }));
  fireEvent.change(screen.getByLabelText("Custom guarantee option 1"), { target: { value: "Sign a handover acknowledgement" } });
  fireEvent.click(screen.getByRole("button", { name: "Submit for approval" }));
  await screen.findByText("Your listing is awaiting admin approval");
  expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ guaranteeOptions: [DEFAULT_RENTAL_GUARANTEES[1], "Sign a handover acknowledgement"] }), expect.any(Object), expect.any(Object));
});

it("lets the owner turn off both prefilled guarantees", async () => {
  await fill();
  fireEvent.click(screen.getByRole("checkbox", { name: DEFAULT_RENTAL_GUARANTEES[0] }));
  fireEvent.click(screen.getByRole("checkbox", { name: DEFAULT_RENTAL_GUARANTEES[1] }));
  expect(screen.getByRole("checkbox", { name: DEFAULT_RENTAL_GUARANTEES[0] })).not.toBeChecked();
  expect(screen.getByRole("checkbox", { name: DEFAULT_RENTAL_GUARANTEES[1] })).not.toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "Submit for approval" }));
  await screen.findByText("Your listing is awaiting admin approval");
  expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ guaranteeOptions: [] }), expect.any(Object), expect.any(Object));
});
it("handles an unexpected upload rejection and retains the draft for retry", async () => {
  mocks.upload.mockRejectedValueOnce(new Error("internal upload failure"));
  await fill(); fireEvent.click(screen.getByRole("button", { name: "Submit for approval" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Your draft is saved");
  expect(mocks.submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Submit for approval" }));
  await screen.findByText("Your listing is awaiting admin approval");
  expect(mocks.create).toHaveBeenCalledTimes(1);
});
it("does not blindly retry an ambiguous initial draft save", async () => {
  mocks.create.mockRejectedValueOnce(new Error("response lost"));
  await fill(); fireEvent.click(screen.getByRole("button", { name: "Submit for approval" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Check My Listings");
  fireEvent.click(screen.getByRole("button", { name: "Submit for approval" }));
  expect(mocks.create).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: /Back to dashboard/ })).toBeEnabled();
});

it("renders a consistent placeholder for absent listing photos", () => {
  const { container } = render(<ListingThumbnail title="Camera" />);
  expect(screen.getByText("No photo")).toBeInTheDocument();
  expect(container.querySelector(".listing-thumbnail")).not.toBeNull();
});
it("replaces broken listing images and recovers when the URL changes", () => {
  const { rerender } = render(<ListingThumbnail title="Camera" url="/broken.jpg" />);
  fireEvent.error(screen.getByRole("img", { name: "Camera" }));
  expect(screen.getByText("Photo unavailable")).toBeInTheDocument();
  rerender(<ListingThumbnail title="Camera" url="/new.jpg" />);
  expect(screen.getByRole("img", { name: "Camera" })).toHaveAttribute("src", "/new.jpg");
});

it("shows real item context and opens the correct listing", () => {
  const openItem = vi.fn();
  const item = { id: "camera-1", title: "Canon camera", description: "Includes lens and charged battery for weekend photography.", type: "rent", typeLabel: "Rent", price: 500, pricePeriod: "day", categoryName: "Cameras", location: "Malabe", condition: "Good", photos: [] } as unknown as import("../services/marketplace").ListingSummary;
  render(<MarketplaceCard item={item} openItem={openItem} />);
  expect(screen.getByText(item.description)).toBeInTheDocument();
  expect(screen.getByText("Rent")).toBeInTheDocument();
  expect(screen.getByText("Good")).toBeInTheDocument();
  expect(screen.getByText("View details")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "View Canon camera" }));
  expect(openItem).toHaveBeenCalledWith("camera-1");
});

it("opens an accessible filter drawer, applies filters, resets them, and restores focus", async () => {
  const view = render(<LiveBrowse openItem={vi.fn()} />);
  const filterButton = await screen.findByRole("button", { name: /Filters/ });
  filterButton.focus();
  fireEvent.click(filterButton);

  expect(await screen.findByRole("dialog", { name: "Filters" })).toBeInTheDocument();
  expect(document.body.style.overflow).toBe("hidden");
  await screen.findByRole("option", { name: "Cameras" });
  fireEvent.change(screen.getByLabelText("Listing type"), { target: { value: "rent" } });
  await waitFor(() => expect(mocks.browse).toHaveBeenLastCalledWith(expect.objectContaining({ type: "rent" })));
  fireEvent.change(screen.getByLabelText("Category"), { target: { value: "Cameras" } });
  await waitFor(() => expect(mocks.browse).toHaveBeenLastCalledWith(expect.objectContaining({ categoryId: 6 })));
  fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "price_asc" } });
  await waitFor(() => expect(mocks.browse).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "price_asc" })));

  fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
  await waitFor(() => expect(mocks.browse).toHaveBeenLastCalledWith(expect.objectContaining({ search: "", type: "all", categoryId: undefined, sort: "newest", page: 1 })));
  expect(screen.getByRole("button", { name: /Filters/ })).not.toHaveClass("has-active-filters");

  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Filters" })).not.toBeInTheDocument());
  expect(document.body.style.overflow).toBe("");
  expect(filterButton).toHaveFocus();
  view.unmount();
});

it("closes the filter drawer when the user taps the outside backdrop", async () => {
  render(<LiveBrowse openItem={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /Filters/ }));
  expect(await screen.findByRole("dialog", { name: "Filters" })).toBeInTheDocument();
  fireEvent.click(screen.getByTestId("browse-filter-backdrop"));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Filters" })).not.toBeInTheDocument());
  expect(document.body.style.overflow).toBe("");
});
