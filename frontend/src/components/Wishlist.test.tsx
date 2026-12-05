import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { WishlistItem, WishlistService } from "../services/wishlist";
const auth = vi.hoisted(() => ({ getUser: vi.fn(), onAuthStateChange: vi.fn() }));
vi.mock("../lib/supabase", () => ({ supabase: { auth } }));
import { WishlistButton, WishlistPage } from "./Wishlist";
const item: WishlistItem = { listingId: "l1", title: "Camera", type: "rent", price: 100, pricePeriod: "day", location: "Campus", listingStatus: "approved", savedAt: "2026-12-01" };
let changed: (event: string, session: unknown) => void;
beforeEach(() => {
  auth.getUser.mockResolvedValue({ data: { user: { id: "buyer" } }, error: null });
  auth.onAuthStateChange.mockImplementation(cb => { changed = cb; return { data: { subscription: { unsubscribe: vi.fn() } } }; });
});
function api(initial: WishlistItem[] = []) {
  let rows = [...initial];
  return {
    fetchWishlist: vi.fn(async () => ({ data: [...rows], error: null })),
    save: vi.fn(async () => { rows = [item]; return { data: { saved: true }, error: null }; }),
    remove: vi.fn(async () => { rows = []; return { data: { saved: false }, error: null }; }),
  };
}
it("gates guests without requesting private data", async () => {
  auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
  const service = api(); const login = vi.fn();
  render(<WishlistButton listingId="l1" onLogin={login} service={service} />);
  fireEvent.click(await screen.findByRole("button", { name: "Log in to use your wishlist" }));
  expect(login).toHaveBeenCalled(); expect(service.fetchWishlist).not.toHaveBeenCalled();
});
it("saves, reloads from server after remount, and removes", async () => {
  const service = api();
  const first = render(<WishlistButton listingId="l1" onLogin={() => {}} service={service} />);
  fireEvent.click(await screen.findByRole("button", { name: "Save to wishlist" }));
  expect(await screen.findByRole("button", { name: "Remove from wishlist" })).toHaveAttribute("aria-pressed", "true");
  first.unmount();
  render(<WishlistButton listingId="l1" onLogin={() => {}} service={service} />);
  fireEvent.click(await screen.findByRole("button", { name: "Remove from wishlist" }));
  await screen.findByRole("button", { name: "Save to wishlist" });
  expect(service.save).toHaveBeenCalledWith("l1"); expect(service.remove).toHaveBeenCalledWith("l1");
});
it("retains saved item on failed removal and reports no false success", async () => {
  const service = api([item]);
  service.remove.mockResolvedValue({ data: null, error: { message: "offline" } } as never);
  render(<WishlistPage service={service} openItem={() => {}} browse={() => {}} onLogin={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Remove Camera from wishlist" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("offline");
  expect(screen.getByText("Camera")).toBeInTheDocument();
  expect(screen.queryByText("Removed from wishlist.")).not.toBeInTheDocument();
});
it("prevents duplicate mutations while waiting", async () => {
  const service = api();
  let resolve!: (value: { data: { saved: boolean }; error: null }) => void;
  service.save.mockImplementation(() => new Promise(r => { resolve = r; }));
  render(<WishlistButton listingId="l1" service={service} onLogin={() => {}} />);
  const button = await screen.findByRole("button", { name: "Save to wishlist" });
  fireEvent.click(button); fireEvent.click(button);
  expect(service.save).toHaveBeenCalledTimes(1);
  await act(async () => resolve({ data: { saved: true }, error: null }));
});
it("shows unavailable saved listings without navigation and allows removal", async () => {
  const service = api([{ ...item, listingStatus: "inactive" }]);
  render(<WishlistPage service={service} openItem={() => {}} browse={() => {}} onLogin={() => {}} />);
  await screen.findByText(/Currently unavailable/);
  expect(screen.queryByRole("button", { name: "View listing" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Remove Camera from wishlist" }));
  await screen.findByText("Your wishlist is empty");
});
it("clears private items on sign-out and fetches again on sign-in", async () => {
  const service = api([item]);
  render(<WishlistPage service={service} openItem={() => {}} browse={() => {}} onLogin={() => {}} />);
  await screen.findByText("Camera");
  act(() => changed("SIGNED_OUT", null));
  expect(screen.queryByText("Camera")).not.toBeInTheDocument();
  service.fetchWishlist.mockResolvedValue({ data: [], error: null });
  act(() => changed("SIGNED_IN", { user: { id: "other" } }));
  await screen.findByText("Your wishlist is empty");
  expect(service.fetchWishlist).toHaveBeenCalledTimes(2);
});
it("retries load errors instead of presenting an empty wishlist", async () => {
  const service = api([item]);
  service.fetchWishlist.mockResolvedValueOnce({ data: null, error: { message: "offline" } } as never);
  render(<WishlistPage service={service} openItem={() => {}} browse={() => {}} onLogin={() => {}} />);
  await screen.findByRole("alert");
  expect(screen.queryByText("Your wishlist is empty")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByText("Camera");
});
it("ignores an old account load that finishes after switching accounts", async () => {
  const service = api();
  let resolve!: (value: { data: WishlistItem[]; error: null }) => void;
  service.fetchWishlist.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  render(<WishlistPage service={service} openItem={() => {}} browse={() => {}} onLogin={() => {}} />);
  await waitFor(() => expect(service.fetchWishlist).toHaveBeenCalledTimes(1));
  act(() => changed("SIGNED_IN", { user: { id: "other" } }));
  await screen.findByText("Your wishlist is empty");
  await act(async () => resolve({ data: [item], error: null }));
  expect(screen.queryByText("Camera")).not.toBeInTheDocument();
});
