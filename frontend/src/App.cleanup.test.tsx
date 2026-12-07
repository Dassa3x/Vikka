import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
vi.mock("./lib/supabase", () => ({ supabase: { auth: {} } }));
vi.mock("./components/LiveListings", () => ({ LiveBrowse: () => <div>Live catalogue</div>, LiveListingForm: () => null, LiveOwnListings: () => null, LiveDetail: () => null, LiveAdminListings: () => null }));
vi.mock("./components/CommunityFeatures", () => ({ LiveNotificationsBell: () => null, LiveNotifications: () => null, LiveReviews: () => null, LiveListingReports: () => null, LiveDisputes: () => null, UnreadBadge: () => null }));
import { Home, Header, Dashboard, InfoPage, Footer } from "./App";
beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
});
it("sends the typed home search to the live catalogue", () => {
  const browse = vi.fn();
  render(<Home navigate={vi.fn()} openBrowse={browse} onPost={vi.fn()} />);
  fireEvent.change(screen.getByRole("textbox", { name: "Search items" }), { target: { value: "  camera  " } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  expect(browse).toHaveBeenCalledWith("All", "All categories", "camera");
});
it("uses the real post action rather than a prototype modal", () => {
  const post = vi.fn();
  render(<Home navigate={vi.fn()} openBrowse={vi.fn()} onPost={post} />);
  fireEvent.click(screen.getByRole("button", { name: "Post an item" }));
  expect(post).toHaveBeenCalledTimes(1);
});
it("routes category choices using current catalogue names", () => {
  const browse = vi.fn();
  render(<Header navigate={vi.fn()} openBrowse={browse} loggedIn={false} accountName="" isAdmin={false} />);
  fireEvent.click(screen.getByRole("button", { name: "Categories" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Cameras & Accessories" }));
  expect(browse).toHaveBeenCalledWith("All", "Cameras & Accessories");
  expect(screen.queryByRole("menuitem", { name: "Furniture" })).not.toBeInTheDocument();
});
it("opens profile settings when the account card is clicked", () => {
  const section = vi.fn();
  render(<Dashboard section="Unknown" navigate={vi.fn()} onSection={section} onPost={vi.fn()} accountEmail="test@example.com" accountName="Test" onLogout={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit your profile" }));
  expect(section).toHaveBeenCalledWith("Account Settings");
});
it("unknown dashboard sections never show sample requests or fake actions", () => {
  const section = vi.fn();
  render(<Dashboard section="Unknown" navigate={vi.fn()} onSection={section} onPost={vi.fn()} accountEmail="test@example.com" accountName="Test" onLogout={vi.fn()} />);
  expect(screen.getByText("Section unavailable")).toBeInTheDocument();
  expect(screen.queryByText("Canon EOS 80D camera kit")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Back to overview" }));
  expect(section).toHaveBeenCalledWith("Overview");
});
it("unknown member pages do not invent ratings or production-ready claims", () => {
  render(<InfoPage title="Kasun’s student profile" goBack={vi.fn()} navigate={vi.fn()} />);
  expect(screen.getByText("This information page is not available.")).toBeInTheDocument();
  expect(screen.queryByText(/4.9 from 12 reviews/)).not.toBeInTheDocument();
});
it("shows Vikka support email and phone as actionable Contact links", () => {
  render(<InfoPage title="Contact" goBack={vi.fn()} navigate={vi.fn()} />);
  const emailLink = screen.getByRole("link", { name: "Email Vikka.lk support at vikkalk@gmail.com" });
  const phoneLink = screen.getByRole("link", { name: "Call Vikka.lk support at +94 74 046 3580" });
  expect(emailLink).toHaveAttribute("href", "mailto:vikkalk@gmail.com");
  expect(emailLink).toHaveTextContent("vikkalk@gmail.com");
  expect(phoneLink).toHaveAttribute("href", "tel:+94740463580");
  expect(phoneLink).toHaveTextContent("+94 74 046 3580");
  expect(screen.getByText(/Use the in-app report path for transaction issues/)).toBeInTheDocument();
});
it("footer keeps actionable guides and a separate agreement link", () => {
  const navigate = vi.fn();
  render(<Footer navigate={navigate} openBrowse={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Help centre" }));
  expect(navigate).toHaveBeenCalledWith("info", { infoTitle: "Help centre" });
  expect(screen.getByRole("link", { name: "Rental Agreement" })).toHaveAttribute("href", "/rental-agreement.html");
  expect(screen.getByText("© 2026 Vikka.lk")).toBeInTheDocument();
  expect(screen.queryByText(/Academic demo/)).not.toBeInTheDocument();
});
it("removes the redundant search shortcut from the navigation", () => {
  const openBrowse = vi.fn();
  render(<Header navigate={vi.fn()} openBrowse={openBrowse} loggedIn={false} accountName="" isAdmin={false} />);
  expect(screen.queryByRole("button", { name: "Search" })).not.toBeInTheDocument();
  expect(openBrowse).not.toHaveBeenCalled();
});
it("keeps an explicitly styled guest login action available for narrow navigation", () => {
  const navigate = vi.fn();
  render(<Header navigate={navigate} openBrowse={vi.fn()} loggedIn={false} accountName="" isAdmin={false} />);
  const login = screen.getByRole("button", { name: "Log in" });
  expect(login).toHaveClass("header-login");
  fireEvent.click(login);
  expect(navigate).toHaveBeenCalledWith("auth", { authMode: "login" });
});
it("normal users navigate directly by name without an account dropdown", () => {
  const navigate = vi.fn();
  const { container } = render(<Header navigate={navigate} openBrowse={vi.fn()} loggedIn accountName="Nimal" isAdmin={false} />);
  fireEvent.click(screen.getByRole("button", { name: "Nimal" }));
  expect(navigate).toHaveBeenCalledWith("dashboard", { dashboardSection: "Overview" });
  expect(container.querySelector("details")).toBeNull();
  expect(screen.queryByText("Admin dashboard")).not.toBeInTheDocument();
});
it("administrators see their name and both destinations in the dropdown", () => {
  const navigate = vi.fn();
  const { container } = render(<Header navigate={navigate} openBrowse={vi.fn()} loggedIn accountName="Dasun" isAdmin />);
  const summary = container.querySelector("summary")!;
  expect(summary).toHaveTextContent("Dasun");
  expect(summary.querySelector(".nav-chevron svg")).not.toBeNull();
  fireEvent.click(summary);
  fireEvent.click(screen.getByRole("button", { name: "Admin dashboard" }));
  expect(navigate).toHaveBeenCalledWith("admin", { adminSection: "Dashboard" });
  fireEvent.click(summary);
  fireEvent.click(screen.getByRole("button", { name: "My account" }));
  expect(navigate).toHaveBeenCalledWith("dashboard", { dashboardSection: "Overview" });
});
it.each([['dasun thenura', 'Dasun'], ['  NIMAL   Perera ', 'Nimal'], ['සමන් පෙරේරා', 'සමන්'], ['', 'My account'], ['user@example.com', 'My account']])('formats the navbar name %s as %s', (name, expected) => {
  render(<Header navigate={vi.fn()} openBrowse={vi.fn()} loggedIn accountName={name} isAdmin={false} />);
  expect(screen.getByRole('button', { name: expected })).toBeInTheDocument();
});
it('closes the admin menu on outside interaction', () => {
  const { container } = render(<Header navigate={vi.fn()} openBrowse={vi.fn()} loggedIn accountName="dasun thenura" isAdmin />);
  fireEvent.click(container.querySelector('summary')!);
  expect(container.querySelector('details')).toHaveAttribute('open');
  expect(container.querySelector('summary')).toHaveTextContent('Dasun');
  fireEvent.pointerDown(document.body);
  expect(container.querySelector('details')).not.toHaveAttribute('open');
});
it('offers a posting action in the mobile menu and supports Escape', () => {
  const navigate = vi.fn();
  const { container } = render(<Header navigate={navigate} openBrowse={vi.fn()} loggedIn accountName="Dasun" isAdmin={false} />);
  const menu = screen.getByRole('button', { name: 'Menu' });
  fireEvent.click(menu);
  expect(menu).toHaveAttribute('aria-expanded', 'true');
  fireEvent.keyDown(menu, { key: 'Escape' });
  expect(menu).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(menu);
  fireEvent.click(container.querySelector('.mobile-post-action')!);
  expect(navigate).toHaveBeenCalledWith('post', undefined);
  expect(menu).toHaveAttribute('aria-expanded', 'false');
});
