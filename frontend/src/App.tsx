import { CSSProperties, FormEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import handoffPusher from "./assets/handoff-pusher.png";
import handoffReceiver from "./assets/handoff-receiver.png";
import handoffCarton from "./assets/handoff-carton-illustrated.png";
import heroCampus from "./assets/vikka-hero-campus.webp";
import vikkaLogo from "./assets/vikka-logo.svg";
import vikkaLogoLight from "./assets/vikka-logo-light.svg";
import { getSupabase } from "./lib/supabase";
import {
  RESEND_COOLDOWN_SECONDS,
  callbackTypeOf,
  isUnconfirmed,
  loginMessage,
  newPasswordMessage,
  recoveryMessage,
  resendConfirmation,
  signupMessage,
  validateRegistration,
} from "./lib/emailAuth";
import { EmptyBlock, ErrorBlock, LoadingBlock, NotConfigured, PhotoLoadNotice } from "./components/Feedback";
import { EligibilityNotice, eligibilityLabel } from "./components/EligibilityNotice";
import { PhotoPicker } from "./components/PhotoPicker";
import { AdminPendingQueue } from "./components/AdminPendingQueue";
import { AdminAuditLog } from "./components/AdminAuditLog";
import { AdminReportsQueue } from "./components/AdminReportsQueue";
import { AdminRequestIssuesQueue } from "./components/AdminRequestIssuesQueue";
import { NotificationsPanel } from "./components/NotificationsPanel";
import { OnboardingChecklist } from "./components/OnboardingChecklist";
import { ReportDialog } from "./components/ReportDialog";
import { RequestDialog } from "./components/RequestDialog";
import { ReviewsPanel } from "./components/ReviewsPanel";
import { WishlistPanel } from "./components/WishlistPanel";
import { RequestsPanel } from "./components/RequestsPanel";
import { ContactPhoneForm } from "./components/ContactPhoneForm";
import { createServices } from "./services";
import { ServicesProvider, useServices } from "./services/context";
import {
  LISTING_CONDITIONS,
  LISTING_LOCATIONS,
  LISTING_STATUS_LABELS,
  LISTING_TYPE_LABELS,
  MAX_GUARANTEES,
  MAX_PHOTOS,
  hasValidationErrors,
  parsePrice,
  validateListingDraft,
  type ListingDraftInput,
  type ListingField,
  type ListingRecord,
  type ListingType as DbListingType,
  type ListingValidationErrors,
} from "./services/listings";
import { BROWSE_PAGE_SIZE, BROWSE_SORTS, formatPrice, type BrowseSort, type CategoryRecord, type ListingSummary } from "./services/marketplace";
import type { ListingPhoto } from "./services/photos";
import type { MarketplaceEligibility } from "./services/profile";
import type { BookedRange, RequestRecord } from "./services/requests";

// Capture the callback before Supabase removes its one-time URL tokens. This
// must run before the client is created, because creating the client consumes
// the tokens in the URL. Read only the type; never store or print the tokens.
const callbackType = callbackTypeOf(window.location.hash, window.location.search);
const recoveryLinkInUrl = callbackType === "recovery";
const confirmationLinkInUrl = callbackType === "signup";

// Created once. null means the backend environment variables are not set.
const supabase = getSupabase();

type Page = "home" | "browse" | "detail" | "auth" | "dashboard" | "post" | "admin" | "info";
type AuthMode = "register" | "login" | "forgot" | "sent" | "reset";
type BrowseState = {
  tab: string;
  query: string;
  categoryId: number | null;
  minPrice: string;
  maxPrice: string;
  conditions: string[];
  sort: BrowseSort;
  page: number;
};
type RouteState = {
  vikka: true;
  index: number;
  page: Page;
  listingId?: string;
  authMode?: AuthMode;
  dashboardSection?: string;
  adminSection?: string;
  infoTitle?: string;
  browse?: BrowseState;
};

const BROWSE_TABS = ["All", "Rent", "Buy", "Exchange", "Donate"];
const defaultBrowse: BrowseState = { tab: "All", query: "", categoryId: null, minPrice: "", maxPrice: "", conditions: [], sort: "newest", page: 1 };

/** The browse filters as a query string, so a filtered page survives a refresh and can be shared. */
function browseQuery(browse: BrowseState): string {
  const params = new URLSearchParams();
  if (browse.tab !== "All") params.set("type", browse.tab);
  if (browse.query.trim()) params.set("q", browse.query.trim());
  if (browse.categoryId) params.set("category", String(browse.categoryId));
  if (browse.minPrice) params.set("min", browse.minPrice);
  if (browse.maxPrice) params.set("max", browse.maxPrice);
  if (browse.conditions.length > 0) params.set("condition", browse.conditions.join(","));
  if (browse.sort !== "newest") params.set("sort", browse.sort);
  if (browse.page > 1) params.set("page", String(browse.page));
  const text = params.toString();
  return text ? `?${text}` : "";
}

function browseFromQuery(query: string): BrowseState {
  const params = new URLSearchParams(query);
  const amount = (value: string | null) => (value && /^\d+(\.\d{1,2})?$/.test(value) ? value : "");
  const page = Number(params.get("page"));
  const sort = params.get("sort");
  const category = Number(params.get("category"));
  return {
    tab: BROWSE_TABS.includes(params.get("type") ?? "") ? (params.get("type") as string) : "All",
    query: params.get("q") ?? "",
    categoryId: Number.isInteger(category) && category > 0 ? category : null,
    minPrice: amount(params.get("min")),
    maxPrice: amount(params.get("max")),
    conditions: (params.get("condition") ?? "").split(",").filter((value) => (LISTING_CONDITIONS as readonly string[]).includes(value)),
    sort: BROWSE_SORTS.includes(sort as BrowseSort) ? (sort as BrowseSort) : "newest",
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
}

const PAGES: Page[] = ["home", "browse", "detail", "auth", "dashboard", "post", "admin", "info"];

/** URL hash for a route, so a page or a listing can be opened and refreshed directly. */
function hashFor(route: RouteState): string {
  if ((route.page === "detail" || route.page === "post") && route.listingId) return `#/${route.page}/${route.listingId}`;
  if (route.page === "browse") return `#/browse${browseQuery(route.browse ?? defaultBrowse)}`;
  return `#/${route.page}`;
}

function routeFromHash(): RouteState | null {
  const [pathPart, queryPart = ""] = window.location.hash.replace(/^#\/?/, "").split("?");
  const [page, param] = pathPart.split("/");
  if (!PAGES.includes(page as Page)) return null;
  const route: RouteState = { vikka: true, index: 0, page: page as Page, browse: defaultBrowse };
  if ((page === "detail" || page === "post") && param) route.listingId = param;
  if (page === "browse") route.browse = browseFromQuery(queryPart);
  return route;
}

/** Counter that lets an effect run again when the user presses "Try again". */
function useReload() {
  const [key, setKey] = useState(0);
  return [key, () => setKey((current) => current + 1)] as const;
}

const photos = {
  desk: "https://images.unsplash.com/photo-1542317854-f9596ae570f7?auto=format&fit=crop&w=1200&q=85",
  camera: "https://images.unsplash.com/photo-1630583206477-f232a811f672?auto=format&fit=crop&w=1200&q=85",
  lens: "https://images.unsplash.com/photo-1594807929862-aa3a564c92c3?auto=format&fit=crop&w=1200&q=85",
  tech: "https://images.unsplash.com/photo-1776919017122-8140e279c889?auto=format&fit=crop&w=1200&q=85",
  calculator: "https://images.unsplash.com/photo-1761546571631-a4d61b55cd2f?auto=format&fit=crop&w=1200&q=85",
  headphones: "https://images.unsplash.com/photo-1607102291356-76abe1f5fdae?auto=format&fit=crop&w=1200&q=85",
  laptop: "https://images.unsplash.com/photo-1646911996830-187b66019a2d?auto=format&fit=crop&w=1200&q=85",
};

const Icon = ({ name, size = 20 }: { name: string; size?: number }) => {
  const paths: Record<string, ReactNode> = {
    search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
    arrow: <><path d="M5 12h14" /><path d="m14 7 5 5-5 5" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    shield: <><path d="M12 3 5 6v5c0 4.5 2.8 8.1 7 10 4.2-1.9 7-5.5 7-10V6l-7-3Z" /><path d="m9 12 2 2 4-4" /></>,
    heart: <path d="M20.8 4.6a5.4 5.4 0 0 0-7.6 0L12 5.8l-1.2-1.2a5.4 5.4 0 0 0-7.6 7.6L12 21l8.8-8.8a5.4 5.4 0 0 0 0-7.6Z" />,
    user: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
    pin: <><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2" /></>,
    calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></>,
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></>,
    plus: <path d="M12 5v14M5 12h14" />,
    grid: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
    menu: <path d="M4 7h16M4 12h16M4 17h16" />,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    upload: <><path d="M12 16V4m0 0L7 9m5-5 5 5" /><path d="M5 15v5h14v-5" /></>,
    star: <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z" />,
    electronics: <path d="M13 2 5 14h7l-1 8 8-12h-7l1-8Z" />,
    book: <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v16H6.5A2.5 2.5 0 0 0 4 21.5v-16Z" /><path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H13v16h4.5a2.5 2.5 0 0 1 2.5 2.5v-16Z" /></>,
    calculator: <><rect x="5" y="2.5" width="14" height="19" rx="2" /><path d="M8 6h8v4H8zM8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01" /></>,
    camera: <><path d="M4 7h4l1.5-2h5L16 7h4v12H4V7Z" /><circle cx="12" cy="13" r="3.5" /></>,
    sports: <><circle cx="12" cy="12" r="9" /><path d="m8.5 4.8 1.2 3.7L6.5 11l-3.3-.4M15.5 4.8l-1.2 3.7 3.2 2.5 3.3-.4M9.7 8.5h4.6l1.5 4.4-3.8 2.7-3.8-2.7 1.5-4.4ZM12 15.6V21M5.1 17.8l3.1-4.9M18.9 17.8l-3.1-4.9" /></>,
    art: <><path d="m4 20 4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Z" /><path d="m13.8 7.7 2.5 2.5M4 20l3-3" /></>,
    furniture: <><path d="M6 12V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v6M4 11v7h16v-7M7 18v3M17 18v3M4 14h16" /></>,
    listings: <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 8h8M8 12h8M8 16h5" /></>,
    sent: <><path d="m3 11 18-8-8 18-2.5-7.5L3 11Z" /><path d="m10.5 13.5 5-5" /></>,
    received: <><path d="M4 13v6h16v-6M12 3v12m0 0-4-4m4 4 4-4" /></>,
    rentals: <><rect x="3" y="7" width="18" height="14" rx="2" /><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12h18" /></>,
    purchases: <><path d="M3 5h2l2 11h11l2-8H6M9 21h.01M17 21h.01" /></>,
    exchange: <><path d="M4 7h16m0 0-4-4m4 4-4 4M20 17H4m0 0 4-4m-4 4 4 4" /></>,
    donation: <><path d="M4 11h16v10H4zM3 7h18v4H3zM12 7v14M12 7C6 7 6 3 9 3c2 0 3 4 3 4Zm0 0c6 0 6-4 3-4-2 0-3 4-3 4Z" /></>,
    reviews: <><path d="M4 4h16v13H9l-5 4V4Z" /><path d="m12 7 1 2 2 .3-1.5 1.5.4 2.2-1.9-1-1.9 1 .4-2.2L9 9.3l2-.3 1-2Z" /></>,
    settings: <><path d="M4 6h16M4 12h16M4 18h16" /><circle cx="9" cy="6" r="2" fill="white" /><circle cx="16" cy="12" r="2" fill="white" /><circle cx="10" cy="18" r="2" fill="white" /></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name] ?? paths.arrow}</svg>;
};

function Button({ children, variant = "primary", onClick, type = "button", disabled = false, className = "" }: {
  children: ReactNode; variant?: "primary" | "secondary" | "ghost" | "danger"; onClick?: () => void; type?: "button" | "submit"; disabled?: boolean; className?: string;
}) {
  return <button className={`btn btn-${variant} ${className}`} onClick={onClick} type={type} disabled={disabled}>{children}</button>;
}

function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: string }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

function Brand({ onClick }: { onClick: () => void }) {
  return (
    <button className="brand" onClick={onClick} aria-label="Vikka.lk home">
      <img className="brand-logo brand-logo-default" src={vikkaLogo} alt="" />
      <img className="brand-logo brand-logo-light" src={vikkaLogoLight} alt="" />
    </button>
  );
}

const CATEGORY_ICONS: Record<string, string> = {
  electronics: "electronics",
  "textbooks-notes": "book",
  "stationery-supplies": "art",
  calculators: "calculator",
  "cameras-accessories": "camera",
  "hostel-essentials": "furniture",
  "clothing-accessories": "user",
  "sports-equipment": "sports",
  other: "grid",
};

function Header({ navigate, openBrowse, loggedIn, accountName, categories }: { navigate: (p: Page, state?: Partial<RouteState>) => void; openBrowse: (tab?: string, categoryId?: number | null) => void; loggedIn: boolean; accountName: string; categories: CategoryRecord[] }) {
  const [open, setOpen] = useState(false);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const categoriesRef = useRef<HTMLDivElement>(null);
  const categoriesButtonRef = useRef<HTMLButtonElement>(null);
  const navItems = [["Rent", "Rent"], ["Buy", "Buy"], ["Exchange", "Exchange"], ["Donate", "Donate"]];
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (!categoriesRef.current?.contains(event.target as Node)) setCategoriesOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);
  const openCategoriesFromKeyboard = () => {
    setCategoriesOpen(true);
    window.setTimeout(() => categoriesRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus(), 0);
  };
  const handleCategoryKeys = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(categoriesRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") {
      event.preventDefault();
      setCategoriesOpen(false);
      categoriesButtonRef.current?.focus();
    } else if (event.key === "ArrowDown" && items.length) {
      event.preventDefault();
      items[(current + 1) % items.length].focus();
    } else if (event.key === "ArrowUp" && items.length) {
      event.preventDefault();
      items[(current - 1 + items.length) % items.length].focus();
    }
  };
  return <header className="site-header">
    <div className="nav-wrap">
      <Brand onClick={() => navigate("home")} />
      <nav className={open ? "main-nav open" : "main-nav"} aria-label="Primary">
        <div className="nav-categories" ref={categoriesRef} onKeyDown={handleCategoryKeys}>
          <button ref={categoriesButtonRef} className={`categories-trigger ${categoriesOpen ? "active" : ""}`} aria-expanded={categoriesOpen} aria-controls="categories-menu" onClick={() => setCategoriesOpen(!categoriesOpen)} onKeyDown={(event) => { if (event.key === "ArrowDown") { event.preventDefault(); openCategoriesFromKeyboard(); } }}>Categories <span aria-hidden="true">⌄</span></button>
          <div id="categories-menu" className={`categories-menu ${categoriesOpen ? "open" : ""}`} role="menu" aria-label="Categories">
            {categories.map((category) => <button role="menuitem" key={category.id} onClick={() => { openBrowse("All", category.id); setCategoriesOpen(false); setOpen(false); }}><span className="nav-category-icon"><Icon name={CATEGORY_ICONS[category.slug] ?? "grid"} size={18} /></span><span>{category.name}</span></button>)}
          </div>
        </div>
        {navItems.map(([item, tab]) => <button key={item} onClick={() => { openBrowse(tab); setOpen(false); }}>{item}</button>)}
        <button onClick={() => { navigate("home"); setOpen(false); window.setTimeout(() => document.querySelector("#how")?.scrollIntoView(), 0); }}>How It Works</button>
      </nav>
      <div className="nav-actions">
        <Button variant="ghost" className="icon-btn" onClick={() => openBrowse()}><Icon name="search" /><span className="sr-only">Search</span></Button>
        {loggedIn ? <Button variant="ghost" onClick={() => navigate("dashboard", { dashboardSection: "Overview" })}><Icon name="user" /> {accountName || "Account"}</Button> : <Button variant="ghost" onClick={() => navigate("auth", { authMode: "login" })}>Log in</Button>}
        <Button onClick={() => loggedIn ? navigate("post") : navigate("auth", { authMode: "register" })}><Icon name="plus" /> Post an item</Button>
        <button className="menu-toggle" onClick={() => setOpen(!open)} aria-expanded={open}><Icon name={open ? "close" : "menu"} /><span className="sr-only">Menu</span></button>
      </div>
    </div>
  </header>;
}

function ListingCard({ item, onOpen }: { item: ListingSummary; onOpen: (item: ListingSummary) => void }) {
  const photo = item.photos[0]?.url;
  return <article className="listing-card">
    <div className="card-image-wrap">
      <button className="card-image-link" onClick={() => onOpen(item)} aria-label={`View ${item.title}`}>
        {photo
          ? <img src={photo} alt={item.title} className="card-image" />
          : <span className="card-image card-image-empty">{item.photosFailed ? "Photo unavailable" : "No photo"}</span>}
      </button>
      <Badge tone={item.type}>{item.typeLabel}</Badge>
    </div>
    <button className="card-copy" onClick={() => onOpen(item)}>
      <div className="card-top"><span>{item.condition || "Condition not stated"}</span><span><Icon name="pin" size={15} />{item.location}</span></div>
      <h3>{item.title}</h3>
      <p className="price">{formatPrice(item)}</p>
      <div className="owner-line"><span>{item.categoryName}</span></div>
    </button>
  </article>;
}

function Home({ navigate, openBrowse, openItem }: { navigate: (p: Page, state?: Partial<RouteState>) => void; openBrowse: (tab?: string, categoryId?: number | null, query?: string) => void; openItem: (item: ListingSummary) => void }) {
  const services = useServices();
  const [fresh, setFresh] = useState<ListingSummary[]>([]);
  const [freshLoading, setFreshLoading] = useState(true);
  const [freshError, setFreshError] = useState("");
  const [freshPhotoError, setFreshPhotoError] = useState("");
  const [reloadKey, reload] = useReload();
  const waysRef = useRef<HTMLElement>(null);
  const [waysVisible, setWaysVisible] = useState(false);
  const [heroQuery, setHeroQuery] = useState("");

  useEffect(() => {
    if (!services) return;
    let active = true;
    setFreshLoading(true);
    setFreshError("");
    void services.marketplace.fetchApprovedListings().then((result) => {
      if (!active) return;
      if (result.error) {
        setFreshError(result.error.message);
        setFresh([]);
        setFreshPhotoError("");
      } else {
        setFresh(result.data.listings);
        setFreshPhotoError(result.data.photoError?.message ?? "");
      }
      setFreshLoading(false);
    });
    return () => {
      active = false;
    };
  }, [services, reloadKey]);
  useEffect(() => {
    const section = waysRef.current;
    if (!section) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setWaysVisible(true);
        observer.disconnect();
      }
    }, { threshold: 0.18 });
    observer.observe(section);
    return () => observer.disconnect();
  }, []);
  const ways = [
    {
      name: "Rent",
      tab: "Rent",
      icon: "calendar",
      copy: "Use it for the days you need.",
      className: "way-rent",
    },
    {
      name: "Buy",
      tab: "Buy",
      icon: "grid",
      copy: "Make it yours for less.",
      className: "way-buy",
    },
    {
      name: "Exchange",
      tab: "Exchange",
      icon: "exchange",
      copy: "Trade what you have.",
      className: "way-exchange",
    },
    {
      name: "Donate",
      tab: "Donate",
      icon: "heart",
      copy: "Pass it to someone who needs it.",
      className: "way-donate",
    },
  ];
  return <main>
    <section className="hero section">
      <div className="hero-copy reveal">
        <Badge tone="verified"><Icon name="shield" size={14} /> Built for the CINEC community</Badge>
        <h1>Good things deserve a <em>second story.</em></h1>
        <p>Rent, buy, exchange or share what you need—within a campus community you can trust.</p>
        <form className="hero-search" onSubmit={(e) => { e.preventDefault(); openBrowse("All", null, heroQuery); }}>
          <Icon name="search" /><input aria-label="Search items" placeholder="Search cameras, calculators, books and more" value={heroQuery} onChange={(e) => setHeroQuery(e.target.value)} /><Button type="submit">Search</Button>
        </form>
        <div className="hero-actions"><Button onClick={() => openBrowse()}>Browse items <Icon name="arrow" /></Button><Button variant="secondary" onClick={() => navigate("auth", { authMode: "register" })}>Post an item</Button></div>
        <div className="trust-row"><span><Icon name="check" /> Open to everyone</span><span><Icon name="check" /> No hidden fees</span><span><Icon name="check" /> Contact stays private</span></div>
      </div>
      <div className="hero-collage reveal delay">
        <div className="collage-float collage-main-wrap">
          <img
            src={heroCampus}
            alt="Student books, calculator, camera and a reusable bag"
            className="collage-main"
          />
        </div>

        <div className="collage-float collage-small-wrap top">
          <img src={photos.headphones} alt="Headphones available to exchange" className="collage-small" />
        </div>
        <div className="collage-float collage-small-wrap bottom">
          <img src={photos.laptop} alt="Laptop stand for sale" className="collage-small" />
        </div>

      </div>
    </section>

    <section className="handoff" aria-label="Discover more. Own less. Make it last. Pass it on.">
      <div className="handoff-scene" aria-hidden="true">
        <span className="handoff-ambient-shadow pusher-shadow" />
        <img className="handoff-figure handoff-pusher" src={handoffPusher} alt="" draggable={false} />

        <div className="handoff-track">
          <div className="handoff-carton">
            <span className="handoff-carton-shadow" />
            <div className="handoff-carton-body">
              <img src={handoffCarton} alt="" draggable={false} />
              <div className="handoff-box-labels">
                <span className="handoff-box-copy copy-discover"><small>VIKKA.LK</small><strong>DISCOVER<br />MORE</strong></span>
                <span className="handoff-box-copy copy-own"><small>VIKKA.LK</small><strong>OWN<br />LESS</strong></span>
                <span className="handoff-box-copy copy-last"><small>VIKKA.LK</small><strong>MAKE IT<br />LAST</strong></span>
                <span className="handoff-box-copy copy-pass"><small>VIKKA.LK</small><strong>PASS IT<br />ON</strong></span>
              </div>
            </div>
          </div>
        </div>

        <span className="handoff-ambient-shadow receiver-shadow" />
        <img className="handoff-figure handoff-receiver" src={handoffReceiver} alt="" draggable={false} />
        <div className="handoff-celebrate"><span /><span /><span /></div>
      </div>
      <p className="sr-only">Discover more. Own less. Make it last. Pass it on.</p>
    </section>

    <section ref={waysRef} className={`section quick-section ${waysVisible ? "is-visible" : ""}`}>
      <div className="section-heading"><div><span className="eyebrow">Choose your way</span><h2>More useful. Less wasteful.</h2></div><p>One trusted place for every kind of campus exchange.</p></div>
      <div className="way-grid">
        {ways.map((way, index) => (
          <button
            type="button"
            className={`way-card ${way.className}`}
            style={{ "--way-index": index } as CSSProperties}
            key={way.name}
            onClick={() => openBrowse(way.tab)}
            aria-label={`Explore ${way.name.toLowerCase()} listings`}
          >
            <span className="way-top">
              <span className="way-number">0{index + 1} / 04</span>
              <span className="way-icon">
                <Icon name={way.icon} size={22} />
              </span>
            </span>

            <span className="way-copy">
              <strong>{way.name}</strong>
              <small>{way.copy}</small>
            </span>

            <span className="way-footer">
              <span>Explore {way.name.toLowerCase()}</span>
              <span className="way-arrow" aria-hidden="true">↗</span>
            </span>
          </button>
        ))}
      </div>
    </section>

    <section className="section">
      <div className="section-heading"><div><span className="eyebrow">Fresh on campus</span><h2>Worth a closer look</h2></div><Button variant="ghost" onClick={() => openBrowse()}>See all listings <Icon name="arrow" /></Button></div>
      {!services ? <NotConfigured /> : freshLoading ? <LoadingBlock label="Loading the latest listings…" /> : freshError ? <ErrorBlock message={freshError} onRetry={reload} /> : fresh.length === 0 ? <EmptyBlock title="No approved listings yet" message="Items appear here once an admin has approved them." action={{ label: "Browse the marketplace", onClick: () => openBrowse() }} /> :
        <>
          {freshPhotoError && <PhotoLoadNotice message={`${freshPhotoError} Listings are shown without their photos.`} onRetry={reload} />}
          <div className="listing-grid">{fresh.slice(0, 4).map((item) => <ListingCard item={item} key={item.id} onOpen={openItem} />)}</div>
        </>}
    </section>

    <section className="trust-band">
      <div className="section trust-inner">
        <div className="trust-copy">
          <Badge tone="light">Your safety matters</Badge>
          <h2>Share items.<br />Keep your details private.</h2>
          <p>
            Anyone can browse. Create a free account with any email address,
            confirm it, and you can post listings and send requests straight
            away. The other person’s name and account email are shared with
            you once a request is sent, and stop being shared when it is
            cancelled.
          </p>
          <Button
            variant="secondary"
            onClick={() =>
              navigate("info", { infoTitle: "Safety on Vikka.lk" })
            }
          >
            See how safety works <Icon name="arrow" size={17} />
          </Button>
        </div>

        <div className="trust-points">
          {[
            [
              "shield",
              "Verified accounts",
              "Every account is tied to a confirmed email address before it can contact an owner.",
            ],
            [
              "check",
              "Reviewed listings",
              "New items are checked before they appear in search.",
            ],
            [
              "star",
              "Ratings after a completed exchange",
              "Both participants can rate each other once the exchange is completed.",
            ],
            [
              "user",
              "Contact stays private",
              "Names, emails and phone numbers are never shown publicly; they are shared only with the two participants of a request.",
            ],
          ].map(([icon, title, copy]) => (
            <div className="trust-point" key={title}>
              <span><Icon name={icon} /></span>
              <section>
                <strong>{title}</strong>
                <p>{copy}</p>
              </section>
            </div>
          ))}
        </div>
      </div>
    </section>

    <section className="section how-section" id="how"><div className="section-heading"><div><span className="eyebrow">Simple from start to finish</span><h2>How Vikka works</h2></div></div>
      <div className="steps">{["Find or post an item", "Send or review a request", "Connect over the request", "Confirm the handover"].map((s, i) => <div key={s}><span>{i + 1}</span><strong>{s}</strong><p>{["Browse approved listings or create one of your own.", "Choose dates, guarantees, or send a short message.", "Contact details are shared when the request is sent.", "Both sides confirm the handover; for a rental the customer reports the return and the owner confirms receipt."][i]}</p></div>)}</div>
    </section>
  </main>;
}

const PRICE_PATTERN = /^\d+(\.\d{1,2})?$/;

function Browse({ openItem, state, setState, categories }: { openItem: (item: ListingSummary) => void; state: BrowseState; setState: (state: BrowseState) => void; categories: CategoryRecord[] }) {
  const services = useServices();
  const { tab, query, categoryId, minPrice, maxPrice, conditions, sort, page } = state;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [items, setItems] = useState<ListingSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(BROWSE_PAGE_SIZE);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [photoError, setPhotoError] = useState("");
  const [reloadKey, reload] = useReload();

  /** Changing a filter starts again on the first page. */
  const update = (next: Partial<BrowseState>) => setState({ ...state, ...next, page: 1 });

  const typeFilter = tab === "Rent" ? "rent" : tab === "Buy" ? "sell" : tab === "Exchange" ? "exchange" : tab === "Donate" ? "donate" : "all";
  const activeCategory = categories.find((category) => category.id === categoryId);
  const priceInvalid = (minPrice !== "" && !PRICE_PATTERN.test(minPrice)) || (maxPrice !== "" && !PRICE_PATTERN.test(maxPrice));
  const min = minPrice === "" ? null : Number(minPrice);
  const max = maxPrice === "" ? null : Number(maxPrice);
  const priceReversed = min !== null && max !== null && max < min;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  useEffect(() => {
    if (!services) return;
    let active = true;
    setLoading(true);
    setError("");

    if (priceInvalid || priceReversed) {
      setError(priceInvalid ? "Enter price amounts with up to two decimals." : "The maximum price cannot be below the minimum price.");
      setItems([]);
      setTotal(0);
      setPhotoError("");
      setLoading(false);
      return;
    }

    const timer = window.setTimeout(() => {
      void services.marketplace.fetchApprovedListings({
        type: typeFilter,
        categoryId,
        search: query,
        minPrice: min,
        maxPrice: max,
        conditions,
        sort,
        page,
      }).then((result) => {
        if (!active) return;
        if (result.error) {
          setError(result.error.message);
          setItems([]);
          setTotal(0);
          setPhotoError("");
        } else {
          setItems(result.data.listings);
          setTotal(result.data.total);
          setPageSize(result.data.pageSize);
          setPhotoError(result.data.photoError?.message ?? "");
        }
        setLoading(false);
      });
    }, 200);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [services, typeFilter, categoryId, query, minPrice, maxPrice, conditions, sort, page, reloadKey, priceInvalid, priceReversed]);

  const clearAll = () => setState(defaultBrowse);

  const toggleCondition = (value: string) =>
    update({ conditions: conditions.includes(value) ? conditions.filter((item) => item !== value) : [...conditions, value] });

  return <main className="browse-page">
    <div className="browse-head section">
      <Badge tone="neutral">CINEC marketplace</Badge><h1>Find something useful</h1><p>Browse approved listings from students around campus.</p>
      <form className="wide-search" onSubmit={(event) => { event.preventDefault(); reload(); }}><Icon name="search" /><input value={query} onChange={(e) => update({ query: e.target.value })} placeholder="Search by item, category or keyword" aria-label="Search listings" /><Button type="submit">Search</Button></form>
      <div className="tabs" role="tablist">{BROWSE_TABS.map((t) => <button role="tab" aria-selected={tab === t} className={tab === t ? "active" : ""} onClick={() => update({ tab: t })} key={t}>{t}</button>)}</div>
      {activeCategory && <div className="active-category" role="status"><span>Category</span><strong>{activeCategory.name}</strong><button onClick={() => update({ categoryId: null })} aria-label={`Clear ${activeCategory.name} category filter`}><Icon name="close" size={15} /></button></div>}
    </div>
    <div className="browse-layout section">
      <aside className={`filters ${filtersOpen ? "open" : ""}`}><div className="filter-title"><strong>Filters</strong><button onClick={() => setFiltersOpen(false)} aria-label="Close filters"><Icon name="close" /></button></div>
        <label>Category<select value={categoryId ?? ""} onChange={(e) => update({ categoryId: e.target.value ? Number(e.target.value) : null })}><option value="">All categories</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
        <fieldset><legend>Price range</legend><div className="price-fields"><input placeholder="Min" aria-label="Minimum price" inputMode="decimal" value={minPrice} onChange={(e) => update({ minPrice: e.target.value.replace(/[^0-9.]/g, "") })} /><span>—</span><input placeholder="Max" aria-label="Maximum price" inputMode="decimal" value={maxPrice} onChange={(e) => update({ maxPrice: e.target.value.replace(/[^0-9.]/g, "") })} /></div>{priceInvalid && <small className="error-text" role="alert">Enter amounts with up to two decimals.</small>}{priceReversed && <small className="error-text" role="alert">The maximum cannot be below the minimum.</small>}<small className="helper">An exchange without a cash amount has no price and is left out when a price is set.</small></fieldset>
        <fieldset><legend>Condition</legend>{LISTING_CONDITIONS.map((x) => <label className="check-row" key={x}><input type="checkbox" checked={conditions.includes(x)} onChange={() => toggleCondition(x)} />{x}</label>)}</fieldset>
        <Button className="full" onClick={() => setFiltersOpen(false)}>Apply filters</Button><Button variant="ghost" className="full" onClick={clearAll}>Clear all</Button>
      </aside>
      <section className="results"><div className="results-bar"><div><strong>{loading ? "…" : `${total} ${total === 1 ? "listing" : "listings"}`}</strong><span> matching your filters</span></div><div><Button variant="secondary" className="mobile-filter" onClick={() => setFiltersOpen(true)}>Filters</Button><select aria-label="Sort listings" value={sort} onChange={(e) => update({ sort: e.target.value as BrowseSort })}><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="price_asc">Price: low to high</option><option value="price_desc">Price: high to low</option><option value="title">Title: A to Z</option></select></div></div>
        {!services ? <NotConfigured /> : loading ? <LoadingBlock label="Loading listings…" /> : error ? <ErrorBlock message={error} onRetry={priceInvalid || priceReversed ? undefined : reload} /> : items.length === 0 ? <EmptyBlock title="No listings found" message="Try a broader search or clear a few filters." action={{ label: "Clear all filters", onClick: clearAll }} /> :
          <>
            {photoError && <PhotoLoadNotice message={`${photoError} Listings are shown without their photos.`} onRetry={reload} />}
            <div className="listing-grid three">{items.map((item) => <ListingCard item={item} key={item.id} onOpen={openItem} />)}</div>
            {total > pageSize && <nav className="pagination" aria-label="Listing pages"><button type="button" className="btn btn-secondary" disabled={page <= 1} onClick={() => setState({ ...state, page: page - 1 })}>Previous</button><span>Page {page} of {pageCount}</span><button type="button" className="btn btn-secondary" disabled={page >= pageCount} onClick={() => setState({ ...state, page: page + 1 })}>Next</button></nav>}
          </>}
      </section>
    </div>
  </main>;
}

const shortDate = (value: string): string =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(
    new Date(`${value}T00:00:00`),
  );

function Detail({ listingId, onRequest, goBack, navigate, loggedIn }: { listingId: string | undefined; onRequest: (listing: ListingSummary) => void; goBack: () => void; navigate: (p: Page, state?: Partial<RouteState>) => void; loggedIn: boolean }) {
  const services = useServices();
  const [item, setItem] = useState<ListingSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [photoError, setPhotoError] = useState("");
  const [sellerConfirmed, setSellerConfirmed] = useState<boolean | null>(null);
  const [booked, setBooked] = useState<BookedRange[] | null>(null);
  const [photo, setPhoto] = useState(0);
  const [reportOpen, setReportOpen] = useState(false);
  const [sellerRating, setSellerRating] = useState<{ averageScore: number; ratingCount: number } | null>(null);
  const [saved, setSaved] = useState<boolean | null>(null);
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [reloadKey, reload] = useReload();

  useEffect(() => {
    if (!services) return;
    if (!listingId) {
      setLoading(false);
      setError("This listing is not available.");
      return;
    }
    let active = true;
    setLoading(true);
    setError("");
    void services.marketplace.fetchListingById(listingId).then((result) => {
      if (!active) return;
      if (result.error) {
        setError(result.error.message);
        setItem(null);
        setPhotoError("");
        setSellerConfirmed(null);
      } else {
        const listing = result.data.listing;
        setItem(listing);
        setPhotoError(result.data.photoError?.message ?? "");
        setSellerConfirmed(result.data.sellerConfirmedStudent);
        setPhoto(0);
        setBooked(null);
        setSellerRating(null);
        setSaved(null);
        setSaveError("");
        if (loggedIn) {
          void services.wishlist.fetchWishlist().then((wishlist) => {
            if (active && !wishlist.error) {
              setSaved(wishlist.data.some((entry) => entry.listingId === listing.id));
            }
          });
        }
        // Only the average and the count are public, never who rated.
        void services.ratings.fetchListingRating(listing.id).then((rating) => {
          if (active && !rating.error) setSellerRating(rating.data);
        });
        // Booked dates are public (dates only) and matter only for rentals.
        if (listing.type === "rent") {
          void services.requests.fetchBookedRanges(listing.id).then((ranges) => {
            if (active && !ranges.error) setBooked(ranges.data);
          });
        }
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [services, listingId, reloadKey, loggedIn]);

  const toggleSaved = async () => {
    if (!services || !item || saveBusy) return;
    if (!loggedIn) {
      navigate("auth", { authMode: "login" });
      return;
    }
    setSaveBusy(true);
    setSaveError("");
    const result = saved ? await services.wishlist.remove(item.id) : await services.wishlist.save(item.id);
    setSaveBusy(false);
    if (result.error) {
      setSaveError(result.error.message);
      return;
    }
    setSaved(result.data.saved);
  };

  if (!services) return <main className="detail-page section"><NotConfigured /></main>;
  if (loading) return <main className="detail-page section"><LoadingBlock label="Loading this listing…" /></main>;
  if (!item) return <main className="detail-page section"><button className="back-link" onClick={goBack}><span>←</span> Back</button><ErrorBlock message={error || "This listing is not available."} onRetry={listingId ? reload : undefined} /></main>;

  const gallery = item.photos;
  const current = gallery[Math.min(photo, Math.max(0, gallery.length - 1))];
  const requestLabel = item.type === "rent" ? "Request to rent" : item.type === "sell" ? "Request to buy" : item.type === "exchange" ? "Make exchange offer" : "Request donation";

  return <main className="detail-page section">
    <button className="back-link" onClick={goBack}><span>←</span> Back</button>
    <div className="detail-layout">
      <section className="gallery">
        {current ? <>
          <div className="main-photo"><img src={current.url} alt={`${item.title}, view ${photo + 1}`} /><button className="expand-btn" onClick={() => window.open(current.url, "_blank")}>View full size</button></div>
          {gallery.length > 1 && <div className="thumbs">{gallery.map((p, i) => <button className={photo === i ? "active" : ""} onClick={() => setPhoto(i)} key={p.id} aria-label={`Select view ${i + 1}`}><img src={p.url} alt="" /></button>)}</div>}
        </> : item.photosFailed
          ? <div className="main-photo"><ErrorBlock message={`${photoError || "The photos could not be loaded."} This listing is not shown as having no photos.`} onRetry={reload} /></div>
          : <div className="main-photo"><span className="card-image-empty">No photos were added to this listing.</span></div>}
      </section>
      <section className="detail-copy">
        <div className="detail-badges"><Badge tone={item.type}>{item.typeLabel}</Badge><Badge tone="verified"><Icon name="check" size={12} /> Admin approved</Badge></div>
        <h1>{item.title}</h1><p className="detail-price">{formatPrice(item)}</p>
        <div className="detail-meta"><span><small>Condition</small><strong>{item.condition || "Not stated"}</strong></span><span><small>Category</small><strong>{item.categoryName}</strong></span><span><small>Location</small><strong>{item.location}</strong></span></div>
        <div className="description"><h2>About this item</h2><p>{item.description || "The seller did not add a description."}</p></div>
        {item.type === "rent" && <div className="availability"><Icon name="calendar" /><div><strong>Rental terms</strong><p>1 to 14 days. Dates are reserved once the owner accepts.</p>{booked && (booked.length > 0 ? <p>Already booked: {booked.map((range) => `${shortDate(range.startDate)} – ${shortDate(range.endDate)}`).join(", ")}</p> : <p>No dates are booked at the moment.</p>)}</div></div>}
        {item.guaranteeOptions.length > 0 && <div className="description"><h2>Guarantee options</h2>{item.guaranteeOptions.map((option) => <div className="safe-option" key={option}><Icon name="check" /><span>{option}</span></div>)}</div>}
        <div className="owner-card"><span className="avatar avatar-lg"><Icon name="user" /></span><div><strong>{sellerConfirmed ? "Confirmed CINEC student" : "Vikka member"}</strong>{sellerRating && sellerRating.ratingCount > 0 && <span className="request-detail">Rated {sellerRating.averageScore.toFixed(1)} / 5 from {sellerRating.ratingCount} {sellerRating.ratingCount === 1 ? "rating" : "ratings"}</span>}<span><Badge tone="verified"><Icon name="check" size={12} /> Approved listing</Badge></span><p>The seller’s contact details are shared once you send a request.</p></div></div>
        <div className="privacy-note"><Icon name="shield" /><p><strong>Contact details stay private.</strong> The other person’s name, account email and saved phone number are shared only with the two participants of a request.</p></div>
        <div className="detail-actions"><Button onClick={() => onRequest(item)}>{requestLabel} <Icon name="arrow" /></Button><Button variant="secondary" onClick={() => void toggleSaved()} disabled={saveBusy}>{saveBusy ? "Saving…" : saved ? "Saved in wishlist" : "Save to wishlist"}</Button></div>
        {saveError && <p className="error-text" role="alert">{saveError}</p>}
        <button className="report-link" onClick={() => setReportOpen(true)}>Report this listing</button>
      </section>
    </div>
    {reportOpen && <Modal onClose={() => setReportOpen(false)}><ReportDialog listingId={item.id} listingTitle={item.title} service={services.reports} loggedIn={loggedIn} onLogin={() => navigate("auth", { authMode: "login" })} onClose={() => setReportOpen(false)} /></Modal>}
  </main>;
}

function Modal({ children, onClose, wide = false }: { children: ReactNode; onClose: () => void; wide?: boolean }) {
  return <div className="modal-backdrop" role="presentation" onMouseDown={onClose}><div className={`modal ${wide ? "modal-wide" : ""}`} role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}><button className="modal-close" onClick={onClose} aria-label="Close"><Icon name="close" /></button>{children}</div></div>;
}

function SummaryRows({ rows }: { rows: string[][] }) {
  return <div className="summary-rows">{rows.map(([a, b]) => <div key={a}><span>{a}</span><strong>{b}</strong></div>)}</div>;
}

function Success({ icon, title, copy, children }: { icon: string; title: string; copy: string; children?: ReactNode }) {
  return <div className="success-state"><span className="success-icon"><Icon name={icon} size={30} /></span><h3>{title}</h3><p>{copy}</p>{children}</div>;
}

function PasswordInput({
  name,
  value,
  onChange,
  required,
  minLength,
  autoComplete,
  placeholder,
}: {
  name?: string;
  value?: string;
  onChange?: (event: { target: HTMLInputElement }) => void;
  required?: boolean;
  minLength?: number;
  autoComplete?: string;
  placeholder?: string;
}) {
  const [visible, setVisible] = useState(false);

  return (
    <span style={{ position: "relative", display: "block" }}>
      <input
        name={name}
        type={visible ? "text" : "password"}
        value={value}
        onChange={onChange}
        required={required}
        minLength={minLength}
        autoComplete={autoComplete}
        placeholder={placeholder}
        style={{ paddingRight: "3.2rem" }}
      />
      <button
        type="button"
        aria-label={visible ? "Hide password" : "Show password"}
        aria-pressed={visible}
        onClick={() => setVisible((current) => !current)}
        style={{
          position: "absolute",
          right: "0.5rem",
          top: "50%",
          transform: "translateY(-50%)",
          display: "grid",
          placeItems: "center",
          width: "2.5rem",
          height: "2.5rem",
          border: 0,
          borderRadius: "0.5rem",
          background: "transparent",
          color: "#667085",
          cursor: "pointer",
        }}
      >
        <svg
          width="19"
          height="19"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
          <circle cx="12" cy="12" r="3" />
          {visible && <path d="m3 3 18 18" />}
        </svg>
      </button>
    </span>
  );
}

function AuthFlow({
  done,
  mode,
  setMode,
  goBack,
  onHome,
}: {
  done: () => void;
  mode: AuthMode;
  setMode: (mode: AuthMode) => void;
  goBack: () => void;
  onHome: () => void;
}) {
  const [step, setStep] = useState(1);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);

  const [signupEmail, setSignupEmail] = useState("");
  const [signupBusy, setSignupBusy] = useState(false);

  // The address whose confirmation email may be sent again, and the cooldown
  // that keeps one person from using up the project's hourly mail allowance.
  const [unconfirmedAddress, setUnconfirmedAddress] = useState("");
  const [resendBusy, setResendBusy] = useState(false);
  const [resendWait, setResendWait] = useState(0);

  const [recoveryEmail, setRecoveryEmail] = useState("");
  const [recoveryBusy, setRecoveryBusy] = useState(false);

  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [resetBusy, setResetBusy] = useState(false);

  if (!supabase) return <NotConfigured />;

  const handleLogin = async () => {
    if (loginBusy) return;

    setError("");
    setNotice("");
    setLoginBusy(true);

    try {
      const { error: loginError } = await supabase.auth.signInWithPassword({
        email: loginEmail.trim(),
        password: loginPassword,
      });

      if (loginError) {
        setError(loginMessage(loginError, loginEmail.trim()));
        if (isUnconfirmed(loginError)) setUnconfirmedAddress(loginEmail.trim());
        return;
      }

      setLoginPassword("");
      setUnconfirmedAddress("");
      done();
    } catch {
      setError("Could not log in. Please check your connection and try again.");
    } finally {
      setLoginBusy(false);
    }
  };

  // Counts the cooldown down once a second while a resend is cooling off.
  useEffect(() => {
    if (resendWait <= 0) return;
    const timer = window.setTimeout(() => setResendWait((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [resendWait]);

  const resend = async (address: string) => {
    if (resendBusy || resendWait > 0) return;

    setError("");
    setNotice("");
    setResendBusy(true);

    const failure = await resendConfirmation(supabase, address, `${window.location.origin}/`);

    setResendBusy(false);

    if (failure) {
      setError(failure);
      return;
    }

    setUnconfirmedAddress("");
    setResendWait(RESEND_COOLDOWN_SECONDS);
    setNotice(`A new confirmation email is on its way to ${address.trim()}. Open the link in it, then log in.`);
  };

  // The same button in two places: the "check your email" step and a refused
  // login, so a lost first email never leaves anybody stuck.
  const resendButton = (address: string) => (
    <p className="resend-row">
      <button
        type="button"
        className="text-link"
        onClick={() => void resend(address)}
        disabled={resendBusy || resendWait > 0}
      >
        {resendBusy
          ? "Sending…"
          : resendWait > 0
            ? `Send the confirmation email again in ${resendWait}s`
            : "Send the confirmation email again"}
      </button>
    </p>
  );

  const submitEmail = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (signupBusy) return;

    const form = new FormData(e.currentTarget);
    const fullName = String(form.get("full_name") ?? "").trim();
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const confirmPassword = String(form.get("confirmPassword") ?? "");

    const invalid = validateRegistration({ fullName, email, password, confirmPassword });
    if (invalid) {
      setError(invalid);
      return;
    }

    setError("");
    setSignupBusy(true);

    try {
      const { data: signupData, error: signupError } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/`,
          data: { full_name: fullName },
        },
      });

      if (signupError) {
        setError(signupMessage(signupError));
        return;
      }

      // When the project does not require email confirmation the account is
      // already signed in; there is no email to wait for.
      if (signupData.session) {
        done();
        return;
      }

      setSignupEmail(email);
      setStep(2);
    } catch (thrown) {
      setError(signupMessage(thrown as { message?: string }));
    } finally {
      setSignupBusy(false);
    }
  };

  const requestPasswordReset = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (recoveryBusy) return;

    setError("");
    setRecoveryBusy(true);

    try {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(
        recoveryEmail.trim(),
        { redirectTo: `${window.location.origin}/` }
      );

      if (resetError) {
        setError(recoveryMessage(resetError));
        return;
      }

      setMode("sent");
    } catch (thrown) {
      setError(recoveryMessage(thrown as { message?: string }));
    } finally {
      setRecoveryBusy(false);
    }
  };

  const saveNewPassword = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (resetBusy) return;

    if (newPassword.length < 8) {
      setError("Use at least 8 characters.");
      return;
    }

    if (newPassword !== confirmNewPassword) {
      setError("Passwords do not match.");
      return;
    }

    setError("");
    setResetBusy(true);

    try {
      const { error: changeError } = await supabase.auth.updateUser({
        password: newPassword,
      });

      if (changeError) {
        setError(newPasswordMessage(changeError));
        return;
      }

      const {
        data: { user },
      } = await supabase.auth.getUser();

      const { error: signOutError } = await supabase.auth.signOut();

      if (signOutError) {
        setError(
          `Password updated, but automatic sign out failed: ${signOutError.message}`
        );
        return;
      }

      setNewPassword("");
      setConfirmNewPassword("");
      setLoginEmail(user?.email ?? recoveryEmail);
      setLoginPassword("");
      setNotice("Password updated. Log in with your new password.");
      setMode("login");
    } catch {
      setError("Could not update the password. Please try again.");
    } finally {
      setResetBusy(false);
    }
  };

  const backLabel =
    mode === "forgot" || mode === "sent"
      ? "Log in"
      : mode === "register" && step > 1
        ? "Previous step"
        : "Back";

  const handleAuthBack = () => {
    if (mode === "forgot" || mode === "sent") {
      setMode("login");
    } else if (mode === "register" && step > 1) {
      setStep(step - 1);
    } else {
      goBack();
    }
  };

  const authPanel =
    mode === "login" ? (
      <>
        <span className="step-label">Welcome back</span>
        <h2>Log in to Vikka</h2>
        <p>
          New to the marketplace?{" "}
          <button className="text-link" onClick={() => setMode("register")}>
            Create an account
          </button>
        </p>

        <form
          className="form-stack"
          onSubmit={(e) => {
            e.preventDefault();
            void handleLogin();
          }}
        >
          <label>
            Email
            <input
              type="email"
              required
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
              autoComplete="email"
              placeholder="you@example.com"
            />
          </label>

          <label>
            Password
            <PasswordInput
              required
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
              autoComplete="current-password"
            />
          </label>

          <button
            type="button"
            className="text-link"
            onClick={() => setMode("forgot")}
          >
            Forgot password?
          </button>

          {notice && <p role="status">{notice}</p>}
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          {unconfirmedAddress && resendButton(unconfirmedAddress)}

          <Button type="submit" className="full" disabled={loginBusy}>
            {loginBusy ? "Logging in..." : "Log in"}
          </Button>
        </form>
      </>
    ) : mode === "forgot" ? (
      <>
        <span className="step-label">Account recovery</span>
        <h2>Reset your password</h2>
        <p>Enter your account email. We’ll send you a password reset link.</p>

        <form className="form-stack" onSubmit={requestPasswordReset}>
          <label>
            Email address
            <input
              type="email"
              required
              value={recoveryEmail}
              onChange={(e) => setRecoveryEmail(e.target.value)}
              autoComplete="email"
              placeholder="Your account email"
            />
          </label>

          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}

          <Button type="submit" className="full" disabled={recoveryBusy}>
            {recoveryBusy ? "Sending..." : "Send reset link"}
          </Button>
        </form>
      </>
    ) : mode === "reset" ? (
      <>
        <span className="step-label">Account recovery</span>
        <h2>Choose a new password</h2>

        <form className="form-stack" onSubmit={saveNewPassword}>
          <label>
            New password
            <PasswordInput
              required
              minLength={8}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          </label>

          <label>
            Confirm new password
            <PasswordInput
              required
              minLength={8}
              autoComplete="new-password"
              value={confirmNewPassword}
              onChange={(e) => setConfirmNewPassword(e.target.value)}
            />
          </label>

          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}

          <Button type="submit" className="full" disabled={resetBusy}>
            {resetBusy ? "Saving..." : "Update password"}
          </Button>
        </form>
      </>
    ) : mode === "sent" ? (
      <Success
        icon="check"
        title="Check your email"
        copy="If the address matches an active account, a password reset link has been sent."
      >
        <Button onClick={() => setMode("login")}>Return to log in</Button>
      </Success>
    ) : null;

  return (
    <main className="auth-page">
      <div className="auth-art">
        <Brand onClick={onHome} />
        <div>
          <Badge tone="light">CINEC community marketplace</Badge>
          <h1>Start your next campus exchange.</h1>
          <p>Useful things, trusted people, and a little less waste.</p>
        </div>
        <div className="auth-photo">
          <img src={photos.desk} alt="Student study essentials" />
        </div>
      </div>

      <div className="auth-panel">
        <div className="auth-back-row">
          <button
            type="button"
            className="auth-back-link"
            onClick={handleAuthBack}
          >
            <span aria-hidden="true">←</span>
            {backLabel}
          </button>
        </div>

        {authPanel || (
          <>
            {step === 1 && (
              <>
                <span className="step-label">Create account</span>
                <h2>Create your account</h2>
                <p>
                  Already a member?{" "}
                  <button
                    className="text-link"
                    onClick={() => setMode("login")}
                  >
                    Log in
                  </button>
                </p>

                <form onSubmit={submitEmail} className="form-stack">
                  <label>
                    Full name
                    <input
                      name="full_name"
                      required
                      placeholder="Your full name"
                    />
                  </label>

                  <label>
                    Email
                    <input
                      name="email"
                      type="email"
                      required
                      placeholder="you@example.com"
                      aria-invalid={!!error}
                    />
                    <small>Any email address works. You will get a link to confirm it.</small>
                    {error && (
                      <small className="error-text">{error}</small>
                    )}
                  </label>

                  <div className="split-fields">
                    <label>
                      Password
                      <PasswordInput
                        name="password"
                        required
                        minLength={8}
                        autoComplete="new-password"
                        placeholder="At least 8 characters"
                      />
                    </label>

                    <label>
                      Confirm password
                      <PasswordInput
                        name="confirmPassword"
                        required
                        minLength={8}
                        autoComplete="new-password"
                        placeholder="Repeat password"
                      />
                    </label>
                  </div>

                  <small className="password-guide">
                    Use at least 8 characters.
                  </small>

                  <label className="check-row">
                    <input type="checkbox" required />
                    I agree to the Terms and Privacy Policy.
                  </label>

                  <Button type="submit" className="full" disabled={signupBusy}>
                    {signupBusy ? "Creating account..." : "Create account"} <Icon name="arrow" />
                  </Button>
                </form>
              </>
            )}

            {step === 2 && (
              <div className="verification">
                <span className="mail-icon">@</span>
                <span className="step-label">Confirm your email</span>
                <h2>Check your email</h2>
                <p>
                  We sent a confirmation link to{" "}
                  <strong>{signupEmail}</strong>.
                </p>
                <p>Open that link, then return here and log in.</p>
                <p className="helper">
                  The link confirms the address and signs you in. It can be used once,
                  and it stops working after a while — ask for a new one if it has.
                </p>
                {notice && <p role="status">{notice}</p>}
                {error && (
                  <p className="error-text" role="alert">
                    {error}
                  </p>
                )}
                {resendButton(signupEmail)}
                <Button className="full" onClick={() => setMode("login")}>
                  Go to log in
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}

const dashboardNav = [
  {
    title: "Workspace",
    items: [
      { label: "Overview", icon: "grid" },
      { label: "My Listings", icon: "listings" },
    ],
  },
  {
    title: "Requests",
    items: [
      { label: "Requests Sent", icon: "sent" },
      { label: "Requests Received", icon: "received" },
    ],
  },
  {
    title: "Activity",
    items: [
      { label: "Rental Bookings", icon: "rentals" },
      { label: "Purchases", icon: "purchases" },
      { label: "Exchange Offers", icon: "exchange" },
      { label: "Donation Requests", icon: "donation" },
    ],
  },
  {
    title: "Your account",
    items: [
      { label: "Wishlist", icon: "heart" },
      { label: "Reviews", icon: "reviews" },
      { label: "Notifications", icon: "bell" },
      { label: "Account Settings", icon: "settings" },
    ],
  },
];

function Dashboard({
  section,
  navigate,
  onSection,
  onPost,
  onEditListing,
  accountEmail,
  accountName,
  currentUserId,
  onLogout,
  onNameSaved,
  eligibility,
  onEligibilityChanged,
}: {
  section: string;
  navigate: (p: Page, state?: Partial<RouteState>) => void;
  onSection: (section: string) => void;
  onPost: () => void;
  onEditListing: (listingId: string) => void;
  accountEmail: string;
  accountName: string;
  currentUserId: string | null;
  onLogout: () => void;
  onNameSaved: (name: string) => void;
  eligibility: MarketplaceEligibility | null;
  onEligibilityChanged: () => void;
}) {
  const services = useServices();
  const [menuOpen, setMenuOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const refreshUnread = useCallback(() => {
    if (!services) return;
    void services.notifications.fetchUnreadCount().then((result) => {
      if (!result.error) setUnread(result.data);
    });
  }, [services]);
  useEffect(() => {
    refreshUnread();
  }, [refreshUnread, section]);
  const initials =
    accountName.trim().split(/\s+/).filter(Boolean).slice(0, 2)
      .map((part) => part[0].toUpperCase()).join("") ||
    accountEmail.slice(0, 2).toUpperCase();

  return (
    <main className="portal">
      <aside className="portal-side">
        <div className="portal-side-head">
          <Brand onClick={() => navigate("home")} />
          <button
            type="button"
            className="portal-menu-toggle"
            aria-label={menuOpen ? "Close dashboard menu" : "Open dashboard menu"}
            aria-expanded={menuOpen}
            aria-controls="dashboard-navigation"
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <Icon name={menuOpen ? "close" : "menu"} />
          </button>
        </div>

        <div
          id="dashboard-navigation"
          className={`portal-side-content ${menuOpen ? "is-open" : ""}`}
        >
          <button
            type="button"
            className="portal-market-link"
            onClick={() => navigate("home")}
          >
            <Icon name="grid" size={17} />
            Back to marketplace
          </button>

          <div className="portal-profile">
            <span className="avatar">{initials}</span>
            <div>
              <strong>{accountName || "Your account"}</strong>
              <small>{eligibilityLabel(eligibility)}</small>
            </div>
          </div>

          <nav aria-label="Dashboard navigation">
            {dashboardNav.map((group) => (
              <div className="portal-nav-group" key={group.title}>
                <span className="portal-nav-title">{group.title}</span>

                {group.items.map((item) => (
                  <button
                    type="button"
                    key={item.label}
                    className={section === item.label ? "active" : ""}
                    aria-current={section === item.label ? "page" : undefined}
                    onClick={() => {
                      onSection(item.label);
                      setMenuOpen(false);
                    }}
                  >
                    <span className="portal-nav-icon">
                      <Icon name={item.icon} size={18} />
                    </span>
                    <span>{item.label}</span>
                    {item.label === "Notifications" && unread > 0 && (
                      <span className="nav-count" aria-label={`${unread} unread`}>{unread}</span>
                    )}
                  </button>
                ))}
              </div>
            ))}
          </nav>

          <button
            type="button"
            className="portal-logout-button"
            onClick={onLogout}
          >
            Log out
          </button>
        </div>
      </aside>


      <section className="portal-main">
        <div className="portal-top">
          <div>
            <span className="eyebrow">Student workspace</span>
            <h1>{section}</h1>
          </div>
          <Button onClick={onPost}>
            <Icon name="plus" /> Post an item
          </Button>
        </div>

        {section === "Overview" ? (
          <Overview setSection={onSection} eligibility={eligibility} onPost={onPost} onBrowse={() => navigate("browse")} />
        ) : section === "My Listings" ? (
          <MyListings onEdit={onEditListing} />
        ) : section === "Account Settings" ? (
          <AccountSettings accountName={accountName} accountEmail={accountEmail} onNameSaved={onNameSaved} eligibility={eligibility} onEligibilityChanged={onEligibilityChanged} />
        ) : section === "Requests Sent" || section === "Requests Received" ? (
          services ? <RequestsPanel key={section} direction={section === "Requests Sent" ? "sent" : "received"} service={services.requests} ratings={services.ratings} /> : <NotConfigured />
        ) : section === "Reviews" ? (
          services ? <ReviewsPanel service={services.ratings} /> : <NotConfigured />
        ) : section === "Wishlist" ? (
          services ? <WishlistPanel service={services.wishlist} onOpen={(listingId) => navigate("detail", { listingId })} /> : <NotConfigured />
        ) : section === "Notifications" ? (
          services ? <NotificationsPanel service={services.notifications} onChanged={refreshUnread} onOpenRequests={() => onSection("Requests Received")} /> : <NotConfigured />
        ) : activitySections[section] ? (
          services ? <RequestsPanel key={section} direction={activitySections[section].direction} onlyType={activitySections[section].type} title={activitySections[section].title} emptyText={activitySections[section].empty} currentUserId={currentUserId} service={services.requests} ratings={services.ratings} /> : <NotConfigured />
        ) : (
          <LaterRelease section={section} />
        )}
      </section>
    </main>
  );
}

function LaterRelease({ section }: { section: string }) {
  return (
    <section className="panel">
      <h2>{section}</h2>
      <p className="helper">This section is part of a later release.</p>
    </section>
  );
}

/**
 * The activity sections are views of the same requests, filtered by listing
 * type. No payment, shipment or delivery is implied by any of them.
 */
const activitySections: Record<
  string,
  { type: DbListingType; direction: "sent" | "all"; title: string; empty: string }
> = {
  "Rental Bookings": { type: "rent", direction: "all", title: "Rental bookings", empty: "You have no rental booking yet." },
  "Purchases": { type: "sell", direction: "sent", title: "Purchases", empty: "You have not asked to buy anything yet." },
  "Exchange Offers": { type: "exchange", direction: "all", title: "Exchange offers", empty: "You have no exchange offer yet." },
  "Donation Requests": { type: "donate", direction: "all", title: "Donation requests", empty: "You have no donation request yet." },
};

function Overview({ setSection, eligibility, onPost, onBrowse }: { setSection: (v: string) => void; eligibility: MarketplaceEligibility | null; onPost: () => void; onBrowse: () => void }) {
  const services = useServices();
  const [data, setData] = useState<{ listings: ListingRecord[]; sent: RequestRecord[]; received: RequestRecord[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, reload] = useReload();

  useEffect(() => {
    if (!services) return;
    let active = true;
    setLoading(true);
    setError("");
    void Promise.all([
      services.listings.fetchOwnListings(),
      services.requests.fetchSentRequests(),
      services.requests.fetchReceivedRequests(),
    ]).then(([own, sent, received]) => {
      if (!active) return;
      const firstError = own.error ?? sent.error ?? received.error;
      if (firstError) {
        setError(firstError.message);
      } else if (own.data && sent.data && received.data) {
        setData({ listings: own.data.listings, sent: sent.data, received: received.data });
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [services, reloadKey]);

  if (!services) return <NotConfigured />;
  if (loading) return <LoadingBlock label="Loading your workspace…" />;
  if (!data) return <ErrorBlock message={error || "Your workspace could not be loaded."} onRetry={reload} />;

  const published = data.listings.filter((listing) => listing.status === "approved").length;
  const waiting = data.listings.filter((listing) => listing.status === "pending").length;
  const toAnswer = data.received.filter((request) => request.status === "pending");

  const stats: Array<[string, string, string, string]> = [
    ["Published listings", String(published), "Visible to everyone", "My Listings"],
    ["Awaiting approval", String(waiting), "With the admin team", "My Listings"],
    ["Requests to answer", String(toAnswer.length), "From other students", "Requests Received"],
    ["Requests you sent", String(data.sent.length), "Waiting or decided", "Requests Sent"],
  ];

  return (
    <>
      {eligibility && (
        <OnboardingChecklist
          eligibility={eligibility}
          hasListings={data.listings.length > 0}
          hasRequests={data.sent.length + data.received.length > 0}
          onOpenSettings={() => setSection("Account Settings")}
          onPost={onPost}
          onBrowse={onBrowse}
        />
      )}

      <div className="stat-grid">
        {stats.map(([title, value, note, target]) => (
          <button type="button" key={title} onClick={() => setSection(target)}>
            <span>{title}</span>
            <strong>{value}</strong>
            <small>{note}</small>
          </button>
        ))}
      </div>

      <div className="dashboard-columns">
        <section className="panel">
          <div className="panel-title">
            <h2>Your latest listings</h2>
            <button type="button" onClick={() => setSection("My Listings")}>View all</button>
          </div>

          {data.listings.length === 0 ? (
            <p className="request-filter-empty">You have not posted a listing yet.</p>
          ) : (
            data.listings.slice(0, 5).map((listing) => (
              <div className="activity" key={listing.id}>
                <span><Icon name="listings" /></span>
                <div>
                  <strong>{listing.title}</strong>
                  <p>{LISTING_STATUS_LABELS[listing.status]}</p>
                </div>
                <small>{listing.location}</small>
              </div>
            ))
          )}
        </section>

        <section className="panel">
          <div className="panel-title">
            <h2>Requests to answer</h2>
          </div>
          {toAnswer.length === 0 ? (
            <p className="request-filter-empty">No request is waiting for your answer.</p>
          ) : (
            toAnswer.slice(0, 3).map((request) => (
              <div className="activity" key={request.id}>
                <span><Icon name="received" /></span>
                <div>
                  <strong>{request.listingTitle}</strong>
                  <p>{request.message || "No message"}</p>
                </div>
              </div>
            ))
          )}
          <Button variant="secondary" onClick={() => setSection("Requests Received")}>Open requests</Button>
        </section>
      </div>
    </>
  );
}

function MyListings({ onEdit }: { onEdit: (listingId: string) => void }) {
  const services = useServices();
  const [rows, setRows] = useState<ListingRecord[]>([]);
  const [photos, setPhotos] = useState<Record<string, ListingPhoto[]>>({});
  const [photosFailed, setPhotosFailed] = useState<string[]>([]);
  const [photoError, setPhotoError] = useState("");
  const [filter, setFilter] = useState("All");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionNote, setActionNote] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ id: string; action: "delete" | "deactivate" } | null>(null);
  const [reloadKey, reload] = useReload();

  useEffect(() => {
    if (!services) return;
    let active = true;
    setLoading(true);
    setError("");
    void services.listings.fetchOwnListings().then(async (result) => {
      if (!active) return;
      if (result.error) {
        setError(result.error.message);
        setLoading(false);
        return;
      }
      setRows(result.data.listings);
      const signed = await services.listings.fetchOwnListingPhotos(result.data.listings.map((listing) => listing.id));
      if (!active) return;
      setPhotos(signed.data.photos);
      setPhotosFailed(signed.data.failedListingIds);
      setPhotoError(signed.error?.message ?? "");
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [services, reloadKey]);

  /** Every action here is a database write; nothing is reported as done unless it was. */
  const run = async (listing: ListingRecord, action: "submit" | "deactivate" | "reactivate" | "delete") => {
    if (!services || busyId) return;
    setBusyId(listing.id);
    setActionError("");
    setActionNote("");
    setConfirm(null);

    const result = action === "delete"
      ? await services.listings.deleteListing(listing.id)
      : await services.listings.setListingStatus(listing.id, action === "deactivate" ? "deactivated" : "pending");

    setBusyId(null);

    if (result.error) {
      setActionError(result.error.message);
      return;
    }

    if (action === "delete") {
      setRows((current) => current.filter((row) => row.id !== listing.id));
      setActionNote(`“${listing.title}” was deleted.`);
      return;
    }

    const updated = result.data as ListingRecord;
    setRows((current) => current.map((row) => (row.id === listing.id ? updated : row)));
    setActionNote(
      action === "deactivate"
        ? `“${listing.title}” is deactivated. It is no longer visible in the marketplace; its requests keep their history.`
        : `“${listing.title}” was sent for admin review. It is not public until an admin approves it.`,
    );
  };

  if (!services) return <NotConfigured />;
  if (loading) return <LoadingBlock label="Loading your listings…" />;
  if (error) return <ErrorBlock message={error} onRetry={reload} />;

  const filters = ["All", "Published", "Pending", "Draft", "Changes requested", "Deactivated", "Transferred"];
  const statusFor = (status: ListingRecord["status"]) => status === "approved" ? "Published" : status === "pending" ? "Pending" : status === "draft" ? "Draft" : status === "deactivated" ? "Deactivated" : status === "transferred" ? "Transferred" : "Changes requested";
  const visible = rows.filter((row) => filter === "All" || statusFor(row.status) === filter);
  const toneFor = (status: ListingRecord["status"]) => status === "approved" ? "success" : status === "pending" ? "warning" : status === "rejected" ? "danger" : "neutral";

  return <section className="panel"><div className="panel-title"><h2>Your listings</h2><div className="tabs compact">{filters.map(item => <button className={filter === item ? "active" : ""} onClick={() => setFilter(item)} key={item}>{item}</button>)}</div></div>
    {photoError && <PhotoLoadNotice message={`${photoError} Listings whose photos are missing are marked “Photo unavailable”.`} onRetry={reload} />}
    {actionError && <p className="error-text" role="alert">{actionError}</p>}
    {actionNote && <p role="status">{actionNote}</p>}
    {visible.length === 0 ? <p className="request-filter-empty">{rows.length === 0 ? "You have not posted a listing yet." : `No listing with the status “${filter}”.`}</p> : visible.map((listing) => {
      const photo = photos[listing.id]?.[0]?.url;
      const busy = busyId === listing.id;
      const askingDelete = confirm?.id === listing.id && confirm.action === "delete";
      const askingDeactivate = confirm?.id === listing.id && confirm.action === "deactivate";
      return <div className="manage-row" key={listing.id}>
        {photo ? <img src={photo} alt="" /> : <span className="manage-thumb-empty" aria-hidden="true">{photosFailed.includes(listing.id) ? "Photo unavailable" : "No photo"}</span>}
        <div>
          <strong>{listing.title}</strong>
          <span>{formatPrice({ type: listing.listing_type, price: Number(listing.price ?? 0), pricePeriod: listing.price_period })} · {listing.location}</span>
          {listing.status === "rejected" && listing.rejection_reason && <span className="error-text">Reason: {listing.rejection_reason}</span>}
          {listing.status === "transferred" && <span className="helper">Completed through the marketplace. The item can no longer be offered, edited or deleted.</span>}
        </div>
        <Badge tone={toneFor(listing.status)}>{statusFor(listing.status)}</Badge>
        <div className="manage-actions">
          {listing.status !== "transferred" && <button type="button" className="btn btn-secondary" onClick={() => onEdit(listing.id)} disabled={busy}>Edit</button>}
          {(listing.status === "draft" || listing.status === "rejected") && <button type="button" className="btn btn-primary" onClick={() => void run(listing, "submit")} disabled={busy}>Submit for review</button>}
          {listing.status === "approved" && (askingDeactivate
            ? <><button type="button" className="btn btn-danger" onClick={() => void run(listing, "deactivate")} disabled={busy}>Confirm deactivate</button><button type="button" className="btn btn-ghost" onClick={() => setConfirm(null)} disabled={busy}>Keep published</button></>
            : <button type="button" className="btn btn-ghost" onClick={() => setConfirm({ id: listing.id, action: "deactivate" })} disabled={busy}>Deactivate</button>)}
          {listing.status === "deactivated" && <button type="button" className="btn btn-primary" onClick={() => void run(listing, "reactivate")} disabled={busy}>Reactivate</button>}
          {listing.status !== "approved" && listing.status !== "transferred" && (askingDelete
            ? <><button type="button" className="btn btn-danger" onClick={() => void run(listing, "delete")} disabled={busy}>Confirm delete</button><button type="button" className="btn btn-ghost" onClick={() => setConfirm(null)} disabled={busy}>Keep listing</button></>
            : <button type="button" className="btn btn-ghost" onClick={() => setConfirm({ id: listing.id, action: "delete" })} disabled={busy}>Delete</button>)}
        </div>
      </div>;
    })}
    <p className="helper">Editing a published listing sends it back for admin review. Deactivating hides a listing from the marketplace without removing its requests. An item completed through a sale, exchange or donation is marked Transferred and can no longer be changed; a returned rental stays published. A listing that has requests or moderation history cannot be deleted.</p>
  </section>;
}

function AccountSettings({ accountName, accountEmail, onNameSaved, eligibility, onEligibilityChanged }: { accountName: string; accountEmail: string; onNameSaved: (name: string) => void; eligibility: MarketplaceEligibility | null; onEligibilityChanged: () => void }) {
  const services = useServices();
  const [name, setName] = useState(accountName);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [contactPhone, setContactPhone] = useState<string | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);

  useEffect(() => {
    setName(accountName);
  }, [accountName]);

  useEffect(() => {
    if (!services) return;
    let active = true;
    void services.profile.fetchMyProfile().then((result) => {
      if (!active) return;
      if (!result.error) {
        setContactPhone(result.data.contactPhone);
        if (result.data.fullName) setName(result.data.fullName);
      }
      setProfileLoaded(true);
    });
    return () => {
      active = false;
    };
  }, [services]);

  const saveName = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!services || !supabase || saving) return;

    setSaving(true);
    setMessage("");
    setError("");

    const result = await services.profile.updateFullName(name);
    if (result.error) {
      setError(result.error.message);
      setSaving(false);
      return;
    }

    const { error: authError } = await supabase.auth.updateUser({ data: { full_name: result.data } });
    setSaving(false);

    if (authError) {
      setError(`Name saved, but the header could not update: ${authError.message}`);
      return;
    }

    setMessage("Name saved.");
    onNameSaved(result.data);
  };

  return (
    <div className="dashboard-columns">
      <form className="panel form-stack" onSubmit={saveName}>
        <h2>Profile & privacy</h2>
        <label>
          Full name
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={100}
          />
        </label>
        <p><strong>Email:</strong> {accountEmail} {eligibility && <Badge tone={eligibility.eligible ? "verified" : "warning"}>{eligibilityLabel(eligibility)}</Badge>}</p>
        {message && <p role="status">{message}</p>}
        {error && <p className="error-text" role="alert">{error}</p>}
        <Button type="submit" disabled={saving}>
          {saving ? "Saving..." : "Save name"}
        </Button>
      </form>

      <section className="panel">
        {/* Campus verification is not open yet. Nothing here asks for a
            registration number, because no normal action needs one. */}
        <div className="form-stack">
          <h2>Campus verification</h2>
          <p>
            <Badge tone="neutral">Coming soon</Badge> Later you will be able to add
            your CINEC student details and get a verified badge. It is not needed to
            post listings or send requests today, and no account is verified yet.
          </p>
          {eligibility && !eligibility.emailConfirmed && (
            <p className="error-text" role="alert">
              Confirm your email address with the link we sent, then you can post right away.
            </p>
          )}
        </div>
      </section>

      <section className="panel">
        {!services ? <NotConfigured /> : !profileLoaded ? <LoadingBlock label="Loading your profile…" /> : (
          <ContactPhoneForm service={services.profile} initialValue={contactPhone} />
        )}
      </section>
    </div>
  );
}

const WIZARD_TITLES = ["What would you like to do?", "Tell us about the item", "Add clear photos", "Set listing details", "Review your listing"];
const WIZARD_STEPS = ["Type", "Details", "Photos", "Options", "Review"];
const WIZARD_STEP_FIELDS: Record<number, ListingField[]> = {
  2: ["title", "description", "categoryId", "location", "condition"],
  4: ["price", "guaranteeOptions", "pickupLocation"],
};
const TYPE_CARDS: Array<{ type: DbListingType; icon: string; copy: string }> = [
  { type: "rent", icon: "calendar", copy: "Earn by lending it for a set time" },
  { type: "sell", icon: "grid", copy: "Pass it on for a fair price" },
  { type: "exchange", icon: "arrow", copy: "Trade it for something useful" },
  { type: "donate", icon: "heart", copy: "Give it to someone who needs it" },
];

function ListingWizard({ listingId, close, eligibility, eligibilityLoading, onOpenSettings, onEligibilityChanged }: { listingId?: string; close: () => void; eligibility: MarketplaceEligibility | null; eligibilityLoading: boolean; onOpenSettings: () => void; onEligibilityChanged: () => void }) {
  const services = useServices();
  const [step, setStep] = useState(1);
  const [type, setType] = useState<DbListingType>("rent");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [condition, setCondition] = useState("");
  const [location, setLocation] = useState("");
  const [priceText, setPriceText] = useState("");
  const [pickupLocation, setPickupLocation] = useState("");
  const [guarantees, setGuarantees] = useState(["Show CINEC Student ID at handover", "Sign a physical handover acknowledgement"]);
  const [photos, setPhotos] = useState<File[]>([]);
  const [uploadedCount, setUploadedCount] = useState(0);
  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [categoryError, setCategoryError] = useState("");
  const [errors, setErrors] = useState<ListingValidationErrors>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState<"draft" | "submit" | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [submittedTitle, setSubmittedTitle] = useState<string | null>(null);
  // Edit mode: the listing being corrected and the photos already saved on it.
  const [editLoading, setEditLoading] = useState(Boolean(listingId));
  const [editError, setEditError] = useState("");
  const [listingStatus, setListingStatus] = useState<ListingRecord["status"] | null>(null);
  const [rejectionReason, setRejectionReason] = useState<string | null>(null);
  const [existingPhotos, setExistingPhotos] = useState<Array<{ id: string; storagePath: string; url: string | null }>>([]);
  const [photoBusy, setPhotoBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!services || !listingId) return;
    let active = true;
    setEditLoading(true);
    setEditError("");
    void (async () => {
      const loaded = await services.listings.fetchOwnListing(listingId);
      if (!active) return;
      if (loaded.error) {
        setEditError(loaded.error.message);
        setEditLoading(false);
        return;
      }

      const listing = loaded.data.listing;
      setDraftId(listing.id);
      setType(listing.listing_type);
      setTitle(listing.title);
      setDescription(listing.description ?? "");
      setCategoryId(listing.category_id ? String(listing.category_id) : "");
      setCondition(listing.condition ?? "");
      setLocation(listing.location);
      setPriceText(listing.price === null || listing.listing_type === "donate" ? "" : String(listing.price));
      setPickupLocation(listing.pickup_location ?? "");
      setGuarantees(listing.guarantee_options ?? []);
      setListingStatus(listing.status);
      setRejectionReason(listing.rejection_reason);

      const signed = await services.listings.fetchOwnListingPhotos([listing.id]);
      if (!active) return;
      const urls = signed.data.photos[listing.id] ?? [];
      setExistingPhotos(
        loaded.data.images.map((image) => ({
          id: image.id,
          storagePath: image.storage_path,
          url: urls.find((photo) => photo.id === image.id)?.url ?? null,
        })),
      );
      setUploadedCount(loaded.data.images.length);
      if (signed.error) {
        setFormError(`${signed.error.message} The saved photos are listed without a preview.`);
      }
      setEditLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [services, listingId]);

  /** Removes one saved photo. The database returns a published listing to review. */
  const removeExistingPhoto = async (photo: { id: string; storagePath: string }) => {
    if (!services || !draftId || photoBusy) return;
    setPhotoBusy(photo.id);
    setFormError("");
    setNotice("");

    const result = await services.listings.removeListingPhoto(draftId, photo.id, photo.storagePath);
    setPhotoBusy(null);

    if (result.error) {
      setFormError(result.error.message);
      return;
    }

    setExistingPhotos((current) => current.filter((item) => item.id !== photo.id));
    setUploadedCount((current) => Math.max(0, current - 1));
    if (listingStatus === "approved") {
      setListingStatus("pending");
      setNotice("The photo was removed. Because this listing was published, it is back in admin review.");
    }
    if (!result.data.storageRemoved) {
      setFormError("The photo was removed from the listing, but the stored file could not be deleted. It is not shown to anyone.");
    }
  };

  useEffect(() => {
    if (!services) return;
    let active = true;
    void services.marketplace.fetchCategories().then((result) => {
      if (!active) return;
      if (result.error) setCategoryError(result.error.message);
      else setCategories(result.data);
    });
    return () => {
      active = false;
    };
  }, [services]);

  const parsedPrice = parsePrice(type, priceText);
  const input: ListingDraftInput = {
    listingType: type,
    title,
    description,
    categoryId: categoryId ? Number(categoryId) : null,
    location,
    condition,
    price: parsedPrice.price,
    guaranteeOptions: guarantees,
    pickupLocation,
  };

  const allErrors = (): ListingValidationErrors => {
    const found = validateListingDraft(input);
    if (parsedPrice.error) found.price = parsedPrice.error;
    return found;
  };

  const goNext = () => {
    if (step === 3 && photos.length + uploadedCount === 0) {
      setFormError("Add at least one photo of the item.");
      return;
    }

    const found = allErrors();
    const stepErrors: ListingValidationErrors = {};
    for (const field of WIZARD_STEP_FIELDS[step] ?? []) {
      if (found[field]) stepErrors[field] = found[field];
    }

    if (hasValidationErrors(stepErrors)) {
      setErrors(stepErrors);
      setFormError("Please fix the highlighted fields before continuing.");
      return;
    }

    setErrors({});
    setFormError("");
    setStep(step + 1);
  };

  /** Saves the listing (and its photos) in the database. Nothing is reported as saved unless it was. */
  const persist = async (mode: "draft" | "submit") => {
    if (!services || busy) return;

    // The database enforces the same rule; this stops the write before it starts.
    if (eligibility && !eligibility.eligible) {
      setFormError("Your account cannot post yet. Open the confirmation link we emailed you, then try again.");
      return;
    }

    // A transferred item is terminal; the database refuses every change to
    // its listing, so the wizard never starts the write.
    if (listingStatus === "transferred") {
      setFormError("This item was completed through the marketplace and can no longer be edited.");
      return;
    }

    const found = allErrors();
    if (hasValidationErrors(found)) {
      setErrors(found);
      setFormError("The listing cannot be saved yet. Please fix the highlighted fields.");
      return;
    }

    setErrors({});
    setFormError("");
    setBusy(mode);

    const saved = draftId
      ? await services.listings.updateOwnListing(draftId, input)
      : await services.listings.createDraftListing(input);

    if (saved.error) {
      setBusy(null);
      setFormError(saved.error.message);
      if (saved.error.fields) setErrors(saved.error.fields as ListingValidationErrors);
      if (saved.error.code === "email_confirmation") onEligibilityChanged();
      return;
    }

    setDraftId(saved.data.id);
    if (listingStatus === "approved" && saved.data.status === "pending") {
      setNotice("Saved. Because this listing was published, the change is back in admin review before it is public again.");
    }
    setListingStatus(saved.data.status);

    if (photos.length > 0) {
      const uploaded = await services.listings.uploadListingPhotos(saved.data.id, photos);
      if (uploaded.error) {
        setBusy(null);
        setFormError(`${uploaded.error.message} The listing itself is saved as a draft; fix the photos and try again.`);
        return;
      }
      setUploadedCount((current) => current + uploaded.data.length);
      setPhotos([]);
    }

    if (mode === "draft") {
      setBusy(null);
      close();
      return;
    }

    const sent = await services.listings.submitListingForReview(saved.data.id);
    setBusy(null);

    if (sent.error) {
      setFormError(`${sent.error.message} The listing is saved as a draft.`);
      return;
    }

    setSubmittedTitle(saved.data.title);
  };

  if (submittedTitle) {
    return (
      <main className="wizard-page">
        <div className="wizard-shell">
          <Success
            icon="check"
            title="Your listing is awaiting admin approval"
            copy={`“${submittedTitle}” was saved and sent to the admin team. It is not public until an admin approves it.`}
          >
            <Badge tone="warning">Pending approval</Badge>
            <Button onClick={close}>Return to dashboard</Button>
          </Success>
        </div>
      </main>
    );
  }

  if (!services) return <main className="wizard-page"><div className="wizard-shell"><NotConfigured /></div></main>;

  if (editLoading) return <main className="wizard-page"><div className="wizard-shell"><LoadingBlock label="Loading this listing…" /></div></main>;

  if (editError) return <main className="wizard-page"><div className="wizard-shell"><ErrorBlock message={editError} /><div className="wizard-actions"><Button variant="secondary" onClick={close}>Back to dashboard</Button></div></div></main>;

  if (eligibilityLoading) return <main className="wizard-page"><div className="wizard-shell"><LoadingBlock label="Checking your account…" /></div></main>;

  if (eligibility && !eligibility.eligible) {
    return (
      <main className="wizard-page">
        <div className="wizard-shell">
          <EligibilityNotice eligibility={eligibility} title="Confirm your email to post" onAction={onOpenSettings} />
          <div className="wizard-actions"><Button variant="secondary" onClick={close}>Back to dashboard</Button></div>
        </div>
      </main>
    );
  }

  const categoryName = categories.find((category) => String(category.id) === categoryId)?.name ?? "Not selected";
  const priceLabel = type === "donate"
    ? "Free"
    : parsedPrice.price === null
      ? (type === "exchange" ? "Open to offers" : "Not set")
      : `Rs. ${parsedPrice.price.toLocaleString("en-LK", { maximumFractionDigits: 2 })}${type === "rent" ? " / day" : ""}`;

  return <main className="wizard-page"><div className="wizard-top"><Brand onClick={close} /><button className="back-link" onClick={close}>← Back to dashboard</button><button onClick={() => void persist("draft")} disabled={busy !== null}>{busy === "draft" ? "Saving…" : listingId ? "Save changes & exit" : "Save draft & exit"}</button></div><div className="wizard-shell">
    {listingStatus === "rejected" && rejectionReason && <p className="error-text" role="alert">The admin team asked for changes: {rejectionReason}</p>}
    {listingStatus === "approved" && <p className="helper">This listing is published. Saving a change or changing a photo sends it back for admin review.</p>}
    {listingStatus === "transferred" && <p className="error-text" role="alert">This item was transferred after a completed request. It is no longer offered and cannot be edited, resubmitted or deleted. Its requests and ratings keep their history.</p>}
    {notice && <p role="status">{notice}</p>}
    <div className="wizard-head"><span className="step-label">{listingId ? "Edit listing" : "New listing"} · Step {step} of 5</span><h1>{WIZARD_TITLES[step - 1]}</h1><div className="wizard-progress">{[1, 2, 3, 4, 5].map(n => <span className={step >= n ? "active" : ""} key={n}><i>{step > n ? <Icon name="check" size={14} /> : n}</i><b>{WIZARD_STEPS[n - 1]}</b></span>)}</div></div>
    {step === 1 && <div className="type-grid">{TYPE_CARDS.map((card) => <button className={type === card.type ? "active" : ""} onClick={() => setType(card.type)} aria-pressed={type === card.type} key={card.type}><span><Icon name={card.icon} /></span><strong>{LISTING_TYPE_LABELS[card.type]}</strong><small>{card.copy}</small></button>)}</div>}
    {step === 2 && <div className="form-card form-stack"><label>
      Listing title
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="What are you listing?"
        aria-invalid={Boolean(errors.title)}
      />
      {errors.title && <small className="error-text" role="alert">{errors.title}</small>}
    </label><div className="split-fields"><label>
      Category
      <select
        value={categoryId}
        onChange={(e) => setCategoryId(e.target.value)}
        aria-invalid={Boolean(errors.categoryId)}
      >
        <option value="">Select a category</option>
        {categories.map((category) => (
          <option key={category.id} value={category.id}>
            {category.name}
          </option>
        ))}
      </select>
      {categoryError && (
        <small className="error-text" role="alert">{categoryError}</small>
      )}
      {errors.categoryId && <small className="error-text" role="alert">{errors.categoryId}</small>}
    </label><label>
          Condition
          <select
            value={condition}
            onChange={(e) => setCondition(e.target.value)}
            aria-invalid={Boolean(errors.condition)}
          >
            <option value="">Select condition</option>
            {LISTING_CONDITIONS.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
          {errors.condition && <small className="error-text" role="alert">{errors.condition}</small>}
        </label></div><label>
        General location
        <select
          value={location}
          onChange={(e) => setLocation(e.target.value)}
          aria-invalid={Boolean(errors.location)}
        >
          <option value="">Select a general area</option>
          {LISTING_LOCATIONS.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
        <small>Never enter a permanent address or live GPS location.</small>
        {errors.location && <small className="error-text" role="alert">{errors.location}</small>}
      </label>
      <label>
        Description
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Describe the actual item and what is included"
          aria-invalid={Boolean(errors.description)}
        />
        {errors.description && <small className="error-text" role="alert">{errors.description}</small>}
      </label></div>}
    {step === 3 && <div className="form-card">
      {existingPhotos.length > 0 && <div className="image-previews">{existingPhotos.map((photo) => <div className="cover" key={photo.id}>{photo.url ? <img src={photo.url} alt="Saved photo of this listing" /> : <span className="card-image-empty">Preview unavailable</span>}<button type="button" onClick={() => void removeExistingPhoto(photo)} disabled={busy !== null || photoBusy !== null}>{photoBusy === photo.id ? "Removing…" : "Remove"}</button></div>)}</div>}
      <PhotoPicker files={photos} onChange={setPhotos} disabled={busy !== null || photoBusy !== null} existingCount={existingPhotos.length} />
      {uploadedCount > 0 && <p className="helper">{uploadedCount} photo{uploadedCount === 1 ? "" : "s"} already saved with this listing.</p>}
      <p className="helper">Tip: photograph the actual item in good light. The first photo is the cover.</p>
    </div>}
    {step === 4 && <div className="form-card form-stack"><div className="split-fields"><label>
      {type === "rent"
        ? "Daily price (Rs.)"
        : type === "sell"
          ? "Sale price (Rs.)"
          : type === "exchange"
            ? "Optional cash amount (Rs.)"
            : "Price (Rs.)"}
      <input
        type="text"
        inputMode="decimal"
        value={type === "donate" ? "0" : priceText}
        disabled={type === "donate"}
        onChange={(e) => setPriceText(e.target.value)}
        placeholder={type === "exchange" ? "Leave empty if none" : "Enter amount"}
        aria-invalid={Boolean(errors.price)}
      />
      {type === "rent" && <p className="helper">Rental price is per day.</p>}
      {type === "donate" && <p className="helper">Donations are free.</p>}
      {errors.price && <small className="error-text" role="alert">{errors.price}</small>}
    </label></div><label>
      Pickup location (optional)
      <input
        value={pickupLocation}
        onChange={(e) => setPickupLocation(e.target.value)}
        maxLength={200}
        placeholder="e.g. Main library entrance"
        aria-invalid={Boolean(errors.pickupLocation)}
      />
      <small>Where you will meet to hand over the item. Never enter a home address. Changing it does not affect requests that were already sent, and it does not send a published listing back for review.</small>
      {errors.pickupLocation && <small className="error-text" role="alert">{errors.pickupLocation}</small>}
    </label><fieldset><legend>Guarantee options</legend><p className="helper">The requester must agree to at least one option. Up to {MAX_GUARANTEES}.</p>{guarantees.map((g, i) => <div className="guarantee-row" key={i}><input value={g} aria-label={`Guarantee option ${i + 1}`} onChange={(e) => setGuarantees(guarantees.map((x, j) => j === i ? e.target.value : x))} /><button type="button" onClick={() => setGuarantees(guarantees.filter((_, j) => j !== i))}>Remove</button></div>)}<Button variant="secondary" onClick={() => setGuarantees([...guarantees, ""])} disabled={guarantees.length >= MAX_GUARANTEES}><Icon name="plus" /> Add guarantee option</Button>{errors.guaranteeOptions && <small className="error-text" role="alert">{errors.guaranteeOptions}</small>}</fieldset><div className="safety-alert"><Icon name="shield" /><p>Options requiring identity uploads, copies, photos, or retention of original documents will be rejected.</p></div></div>}
    {step === 5 && <div className="review-layout"><div className="form-card">
      <h2>{title.trim() || "Untitled listing"}</h2>
      <p>{description.trim() || "No description added"}</p>
    </div><div className="form-card"><h2>Ready for review</h2><SummaryRows rows={[["Type", LISTING_TYPE_LABELS[type]], ["Category", categoryName], ["Condition", condition || "Not selected"], ["Location", location || "Not selected"], [type === "rent" ? "Daily price" : "Price", priceLabel], ["Pickup", pickupLocation.trim() || "Not set"], ["Images", `${uploadedCount + photos.length} of ${MAX_PHOTOS}`], ["Guarantees", String(guarantees.filter((g) => g.trim()).length)]]} /><div className="no-payment"><strong>Admin approval required</strong><p>Your listing will not be public until it passes the prohibited-item and safety review.</p></div><label className="check-row"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I confirm this item follows the Terms and Prohibited Items policy.</label></div></div>}
    {formError && <p className="error-text" role="alert">{formError}</p>}
    <div className="wizard-actions"><Button variant="secondary" onClick={() => step === 1 ? close() : setStep(step - 1)} disabled={busy !== null}>{step === 1 ? "Cancel" : "Back"}</Button>{step === 5
      ? <Button onClick={() => void persist("submit")} disabled={busy !== null || !confirmed}>{busy === "submit" ? "Submitting…" : "Submit for approval"} <Icon name="arrow" /></Button>
      : <Button onClick={goNext} disabled={busy !== null}>Continue <Icon name="arrow" /></Button>}</div></div></main>;
}

const adminNav = ["Listing Approval", "Reports", "Transaction Issues", "Audit Log"];

function Admin({ navigate, section, onSection, currentUserId, onLogout }: { navigate: (p: Page, state?: Partial<RouteState>) => void; section: string; onSection: (section: string) => void; currentUserId: string | null; onLogout: () => void }) {
  const services = useServices();
  const [access, setAccess] = useState<"loading" | "admin" | "denied">("loading");

  useEffect(() => {
    if (!services) return;
    let active = true;
    void services.profile.fetchMyRole().then((result) => {
      if (!active) return;
      setAccess(!result.error && result.data === "admin" ? "admin" : "denied");
    });
    return () => {
      active = false;
    };
  }, [services]);

  if (!services) return <main className="portal admin"><section className="portal-main"><NotConfigured /></section></main>;
  if (access === "loading") return <main className="portal admin"><section className="portal-main"><LoadingBlock label="Checking admin access…" /></section></main>;
  if (access === "denied") return <main className="portal admin"><section className="portal-main"><div className="panel"><h2>Admin access required</h2><p>Your account does not have the admin role, so the moderation queue is not available.</p><Button onClick={() => navigate("home")}>Back to the marketplace</Button></div></section></main>;

  return <main className="portal admin"><aside className="portal-side"><Brand onClick={() => navigate("home")} /><Badge tone="neutral">Admin portal</Badge><nav>{adminNav.map(n => <button className={section === n ? "active" : ""} onClick={() => onSection(n)} key={n}><Icon name={n === "Audit Log" ? "calendar" : "shield"} />{n}</button>)}</nav><Button variant="ghost" onClick={() => navigate("home")}>← Public marketplace</Button><button type="button" className="portal-logout-button" onClick={onLogout}>Log out</button></aside><section className="portal-main"><div className="portal-top"><div><span className="eyebrow">Vikka operations</span><h1>{section}</h1></div><span className="admin-user"><span className="avatar"><Icon name="shield" size={16} /></span> Admin</span></div>{section === "Audit Log" ? <AdminAuditLog service={services.moderation} /> : section === "Reports" ? <AdminReportsQueue service={services.reports} /> : section === "Transaction Issues" ? <AdminRequestIssuesQueue service={services.requests} /> : <AdminPendingQueue service={services.moderation} currentUserId={currentUserId} />}</section></main>;
}

function InfoPage({ title, goBack, navigate }: { title: string; goBack: () => void; navigate: (p: Page, state?: Partial<RouteState>) => void }) {
  const content: Record<string, [string, string[]]> = {
    "Safety on Vikka.lk": ["Meet safely, protect your information, and inspect every item before completing an exchange.", ["Meet in a busy campus location.", "Never hand over original identity documents.", "Contact details are shared only with the two participants of a request, from the moment it is sent."]],
    "Privacy": ["Your account email, phone number, recovery email, and sensitive details are never shown publicly.", ["We use general areas, not permanent addresses.", "Vikka.lk does not request live GPS locations.", "Identity-document images are not accepted.", "A saved contact phone number is shared only with the two participants of a request; it is format-checked, never independently verified."]],
    "Terms": ["Use Vikka.lk respectfully, and only for genuine and lawful exchanges.", ["Listings require admin approval.", "Users arrange payment and collection directly.", "Prohibited or misleading listings may be removed."]],
    "Prohibited items": ["Some items cannot be listed in the marketplace.", ["Weapons, illegal drugs, and stolen goods", "Student IDs, bank cards, and fake documents", "Prescription medicine, alcohol, tobacco, and counterfeit products"]],
    "Help centre": ["Help with listings, requests, handovers and account access.", ["Sending a request and what contact details are shared", "Listing approval, edits and deactivation", "Handover and return confirmations"]],
    "Contact": ["There is no support channel in the app yet.", ["Reports sent from a listing page go to the admin team.", "In-app notifications cover request changes; no email or push notifications are sent.", "No SMS or push notifications are used."]],
  };
  const [intro, bullets] = content[title] ?? ["This information page has not been written yet.", []];
  return <main className="info-page section"><button className="back-link" onClick={goBack}>← Back</button><Badge tone="verified">Vikka.lk guide</Badge><h1>{title}</h1><p className="info-lead">{intro}</p>{bullets.length > 0 && <section className="panel info-panel">{bullets.map((item) => <div key={item}><Icon name="check" /><span>{item}</span></div>)}</section>}<Button variant="secondary" onClick={() => navigate("home")}>Return home</Button></main>;
}

function Footer({ navigate, openBrowse }: { navigate: (p: Page, state?: Partial<RouteState>) => void; openBrowse: (tab?: string) => void }) {
  return <footer><div className="section footer-grid"><div><Brand onClick={() => navigate("home")} /><p>Rent. Sell. Exchange. Share.<br />A trusted marketplace for campus life.</p></div><div><strong>Marketplace</strong>{["Browse", "Rent", "Buy", "Exchange", "Donate"].map(x => <button onClick={() => openBrowse(x === "Browse" ? "All" : x)} key={x}>{x}</button>)}</div><div><strong>Support</strong>{["How it works", "Safety", "Help centre", "Contact"].map(x => <button onClick={() => x === "How it works" ? (navigate("home"), window.setTimeout(() => document.querySelector("#how")?.scrollIntoView(), 0)) : navigate("info", { infoTitle: x === "Safety" ? "Safety on Vikka.lk" : x })} key={x}>{x}</button>)}</div><div><strong>Legal</strong>{["Terms", "Privacy", "Prohibited items"].map(x => <button onClick={() => navigate("info", { infoTitle: x })} key={x}>{x}</button>)}</div></div><div className="footer-bottom section"><span>© 2026 Vikka.lk · Interactive prototype</span><button onClick={() => navigate("admin", { adminSection: "Listing Approval" })}>Admin portal</button></div></footer>;
}


function VikkaLoadingScreen({ progress, message }: { progress: number; message: string }) {
  return (
    <div className="vikka-loader-inner" role="status" aria-live="polite" aria-label="Loading Vikka marketplace">
      <div className="loader-orbit loader-orbit-one" aria-hidden="true" />
      <div className="loader-orbit loader-orbit-two" aria-hidden="true" />
      <div className="loader-card loader-card-left" aria-hidden="true">
        <span className="loader-card-icon">↗</span>
        <span className="loader-card-line loader-card-line-long" />
        <span className="loader-card-line" />
      </div>
      <div className="loader-card loader-card-right" aria-hidden="true">
        <span className="loader-heart">♡</span>
        <span className="loader-card-line loader-card-line-long" />
        <span className="loader-card-line" />
      </div>

      <div className="vikka-loader-content">
        <div className="vikka-loader-brand" aria-label="Vikka.lk">
          <img className="vikka-loader-logo" src={vikkaLogo} alt="" />
        </div>
        <div className="loader-scene" aria-hidden="true">
          <div className="loader-bag">
            <span className="loader-bag-handle" />
            <span className="loader-bag-logo">v.</span>
            <span className="loader-bag-shine" />
          </div>
          <span className="loader-spark loader-spark-one">✦</span>
          <span className="loader-spark loader-spark-two">✳</span>
          <span className="loader-spark loader-spark-three">✦</span>
          <span className="loader-ground" />
        </div>
        <p className="loader-eyebrow">YOUR CAMPUS MARKETPLACE</p>
        <h1>Good things are<br /><em>on their way.</em></h1>
        <p className="loader-message">{message}</p>
        <div className="loader-progress-track" aria-hidden="true">
          <span style={{ width: `${progress}%` }} />
        </div>
        <div className="loader-progress-meta">
          <span>Getting Vikka ready</span>
          <strong>{Math.round(progress)}%</strong>
        </div>
        <div className="loader-footer">
          <span className="loader-pulse" />
          <span>Rent · Sell · Exchange · Share</span>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const services = useMemo(() => {
    const client = getSupabase();
    return client ? createServices(client) : null;
  }, []);
  const initialRoute: RouteState = window.history.state?.vikka ? window.history.state : routeFromHash() ?? { vikka: true, index: 0, page: "home", browse: defaultBrowse };
  const [route, setRoute] = useState<RouteState>(initialRoute); const [browseState, setBrowseState] = useState<BrowseState>(initialRoute.browse ?? defaultBrowse); const [feedback, setFeedback] = useState(""); const [feedbackTone, setFeedbackTone] = useState<"success" | "notice">("success"); const [requestTarget, setRequestTarget] = useState<ListingSummary | null>(null); const [loggedIn, setLoggedIn] = useState(false); const [signIn, setSignIn] = useState(false); 
  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [accountEmail, setAccountEmail] = useState("");
  const [accountName, setAccountName] = useState("");
  const [authReady, setAuthReady] = useState(false);
  const [eligibility, setEligibility] = useState<MarketplaceEligibility | null>(null);
  const [eligibilityLoading, setEligibilityLoading] = useState(false);
  const [eligibilityKey, setEligibilityKey] = useState(0);
  const [verificationPrompt, setVerificationPrompt] = useState(false);
  const reloadEligibility = useCallback(() => setEligibilityKey((current) => current + 1), []);

  useEffect(() => {
    if (!supabase) {
      setAuthReady(true);
      return;
    }

    let active = true;

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (!active) return;

        setLoggedIn(Boolean(session));
        setAccountId(session?.user.id ?? null);
        setAccountEmail(session?.user.email ?? "");
        setAccountName(String(session?.user.user_metadata?.full_name ?? ""));

        if (event === "PASSWORD_RECOVERY") {
          setRoute((current) => ({
            ...current,
            page: "auth",
            authMode: "reset",
          }));
        }

      }
    );

    // Supabase processes a recovery link during initialization. If the
    // event arrives before this React effect subscribes, the callback type
    // captured above still lets us display the reset form after getSession.
    void supabase.auth.getSession()
      .then(({ data: { session }, error }) => {
        if (!active) return;

        setLoggedIn(Boolean(session));
        setAccountId(session?.user.id ?? null);
        setAccountEmail(session?.user.email ?? "");
        setAccountName(String(session?.user.user_metadata?.full_name ?? ""));

        // A confirmation link lands with a session already in the URL, so the
        // person is signed in. Send them to the dashboard and say what happened,
        // instead of dropping them on a home page that looks untouched.
        if (confirmationLinkInUrl && !recoveryLinkInUrl) {
          window.history.replaceState({}, document.title, `${window.location.pathname}#/dashboard`);
          if (session) {
            setRoute((current) => ({ ...current, page: "dashboard", dashboardSection: "Overview" }));
            setFeedbackTone("success");
            setFeedback("Your email is confirmed. You are signed in.");
          } else {
            setRoute((current) => ({ ...current, page: "auth", authMode: "login" }));
            setFeedbackTone("notice");
            setFeedback("That confirmation link has expired or was already used. Log in, or request a new link.");
          }
        }

        if (recoveryLinkInUrl) {
          setRoute((current) => ({
            ...current,
            page: "auth",
            authMode: session && !error ? "reset" : "forgot",
          }));
          if (!session || error) {
            setFeedbackTone("notice");
            setFeedback("Reset link expired or invalid. Request a new link.");
          }
        }
      })
      .catch(() => {
        if (active && recoveryLinkInUrl) {
          setRoute((current) => ({ ...current, page: "auth", authMode: "forgot" }));
          setFeedbackTone("notice");
          setFeedback("Could not open the reset link. Request a new one.");
        }
      })
      .finally(() => {
        if (active) setAuthReady(true);
      });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);
  useEffect(() => {
    if (!services) return;
    let active = true;
    void services.marketplace.fetchCategories().then((result) => {
      if (active && !result.error) setCategories(result.data);
    });
    return () => {
      active = false;
    };
  }, [services]);

  // The database decides who may post and request; this only reads its verdict.
  useEffect(() => {
    if (!services || !accountId) {
      setEligibility(null);
      setEligibilityLoading(false);
      return;
    }

    let active = true;
    setEligibilityLoading(true);
    void services.profile.fetchMarketplaceEligibility().then((result) => {
      if (!active) return;
      setEligibility(result.error ? null : result.data);
      setEligibilityLoading(false);
    });
    return () => {
      active = false;
    };
  }, [services, accountId, eligibilityKey]);

  const [loading, setLoading] = useState(true);
  const [loadingLeaving, setLoadingLeaving] = useState(false);
  const [loadingProgress, setLoadingProgress] = useState(8);
  const [loadingMessage, setLoadingMessage] = useState("Warming up your campus marketplace...");

  const page = route.page;
  const navigate = useCallback((nextPage: Page, state: Partial<RouteState> = {}) => {
    const next: RouteState = { ...route, ...state, vikka: true, index: route.index + 1, page: nextPage, browse: state.browse ?? browseState };
    window.history.pushState(next, "", hashFor(next));
    setRoute(next);
    window.scrollTo(0, 0);
  }, [route, browseState]);
  const goBack = useCallback((fallback: Page = "home") => route.index > 0 ? window.history.back() : navigate(fallback), [route.index, navigate]);
  const handleLogout = async () => {
    const client = getSupabase();
    if (!client) {
      navigate("home");
      return;
    }

    const { error } = await client.auth.signOut();

    if (error) {
      setFeedbackTone("notice");
      setFeedback("Could not log out just now. Check your connection and try again.");
      return;
    }

    navigate("home");
  };
  useEffect(() => {
    if (!authReady) return;

    window.history.replaceState({ ...route, browse: browseState }, "", hashFor(route));
  }, [authReady, route, browseState]);
  useEffect(() => {
    const onPop = (event: PopStateEvent) => { const next: RouteState = event.state?.vikka ? event.state : routeFromHash() ?? { vikka: true, index: 0, page: "home", browse: defaultBrowse }; setRoute(next); setBrowseState(next.browse ?? defaultBrowse); setRequestTarget(null); setSignIn(false); };
    window.addEventListener("popstate", onPop);
    return () => { window.removeEventListener("popstate", onPop); };
  }, []);
  useEffect(() => {
    let cancelled = false;
    let finished = false;
    let messageIndex = 0;
    const messages = [
      "Warming up your campus marketplace...",
      "Getting the good finds ready...",
      "Making room for your next great find...",
      "Almost there — setting everything in place..."
    ];
    const startedAt = Date.now();
    const messageTimer = window.setInterval(() => {
      messageIndex = (messageIndex + 1) % messages.length;
      if (!cancelled) setLoadingMessage(messages[messageIndex]);
    }, 1900);
    const progressTimer = window.setInterval(() => {
      if (!cancelled) setLoadingProgress((current) => Math.min(92, current + Math.max(1, (92 - current) * 0.12)));
    }, 180);
    const finish = () => {
      if (cancelled || finished) return;
      finished = true;
      window.clearInterval(messageTimer);
      window.clearInterval(progressTimer);
      window.clearTimeout(fallback);
      const remaining = Math.max(0, 1450 - (Date.now() - startedAt));
      window.setTimeout(() => {
        if (cancelled) return;
        setLoadingProgress(100);
        setLoadingMessage("All set. Welcome to Vikka!");
        window.setTimeout(() => {
          if (cancelled) return;
          setLoadingLeaving(true);
          window.setTimeout(() => { if (!cancelled) setLoading(false); }, 420);
        }, 220);
      }, remaining);
    };

    const waitForImage = (img: HTMLImageElement) => {
      if (img.complete) {
        return typeof img.decode === "function"
          ? img.decode().catch(() => undefined)
          : Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        const settle = () => resolve();
        img.addEventListener("load", settle, { once: true });
        img.addEventListener("error", settle, { once: true });
      }).then(() => typeof img.decode === "function" ? img.decode().catch(() => undefined) : undefined);
    };

    const waitForAssets = async () => {
      if (document.readyState !== "complete") {
        await new Promise<void>((resolve) => window.addEventListener("load", () => resolve(), { once: true }));
      }
      const images = Array.from(document.images);
      const imagePromises = images.map(waitForImage);
      const fontsPromise = "fonts" in document ? document.fonts.ready.catch(() => undefined) : Promise.resolve();
      await Promise.all([Promise.all(imagePromises), fontsPromise]);
    };

    const fallback = window.setTimeout(finish, 10000);
    waitForAssets().then(finish).catch(finish);
    return () => {
      cancelled = true;
      window.clearInterval(messageTimer);
      window.clearInterval(progressTimer);
      window.clearTimeout(fallback);
    };
  }, []);

  const openBrowse = (tab = "All", categoryId?: number | null, query?: string) => { const next: BrowseState = { ...browseState, tab, categoryId: categoryId === undefined ? browseState.categoryId : categoryId, page: 1, query: query === undefined ? browseState.query : query }; setBrowseState(next); navigate("browse", { browse: next }); };
  const openItem = (item: ListingSummary) => navigate("detail", { listingId: item.id });
  const requestListing = (listing: ListingSummary) => {
    if (!loggedIn) {
      setSignIn(true);
      return;
    }
    if (eligibility && !eligibility.eligible) {
      setVerificationPrompt(true);
      return;
    }
    setRequestTarget(listing);
  };
  let pageContent: ReactNode;
  if (page === "home") pageContent = <Home navigate={navigate} openBrowse={openBrowse} openItem={openItem} />;
  else if (page === "browse") pageContent = <Browse openItem={openItem} state={browseState} setState={setBrowseState} categories={categories} />;
  else if (page === "detail") pageContent = <Detail listingId={route.listingId} onRequest={requestListing} goBack={() => goBack("browse")} navigate={navigate} loggedIn={loggedIn} />;
  else if (page === "auth") pageContent = <AuthFlow mode={route.authMode ?? "register"} setMode={(authMode) => setRoute(current => ({ ...current, authMode }))} goBack={() => goBack("home")} onHome={() => navigate("home")} done={() => { setLoggedIn(true); navigate("dashboard", { dashboardSection: "Overview" }) }} />;
  else if ((page === "dashboard" || page === "post" || page === "admin") && authReady && !loggedIn) pageContent = <AuthFlow mode={route.authMode ?? "login"} setMode={(authMode) => setRoute(current => ({ ...current, authMode }))} goBack={() => goBack("home")} onHome={() => navigate("home")} done={() => setLoggedIn(true)} />;
  else if (page === "dashboard") pageContent = (
    <Dashboard
      section={route.dashboardSection ?? "Overview"}
      navigate={navigate}
      onSection={(dashboardSection) => navigate("dashboard", { dashboardSection })}
      onPost={() => navigate("post")}
      onEditListing={(listingId) => navigate("post", { listingId })}
      accountEmail={accountEmail}
      accountName={accountName}
      currentUserId={accountId}
      onLogout={() => void handleLogout()}
      onNameSaved={(name) => setAccountName(name)}
      eligibility={eligibility}
      onEligibilityChanged={reloadEligibility}
    />
  );
  else if (page === "post") pageContent = <ListingWizard key={route.listingId ?? "new"} listingId={route.listingId} close={() => navigate("dashboard", { dashboardSection: "My Listings" })} eligibility={eligibility} eligibilityLoading={eligibilityLoading} onOpenSettings={() => navigate("dashboard", { dashboardSection: "Account Settings" })} onEligibilityChanged={reloadEligibility} />;
  else if (page === "admin") pageContent = <Admin navigate={navigate} section={route.adminSection ?? "Listing Approval"} onSection={(adminSection) => navigate("admin", { adminSection })} currentUserId={accountId} onLogout={() => void handleLogout()} />;
  else pageContent = <InfoPage title={route.infoTitle ?? "About Vikka.lk"} goBack={() => goBack("home")} navigate={navigate} />;
  const standalone = page === "auth" || page === "dashboard" || page === "post" || page === "admin";
  return <ServicesProvider services={services}><div className="app">
    {loading && <div className={loadingLeaving ? "vikka-loader is-leaving" : "vikka-loader"}><VikkaLoadingScreen progress={loadingProgress} message={loadingMessage} /></div>}
    {!standalone && <Header navigate={navigate} openBrowse={openBrowse} loggedIn={loggedIn} accountName={accountName} categories={categories} />}
    {pageContent}
    {!standalone && <Footer navigate={navigate} openBrowse={openBrowse} />}
    {feedback && <div className={`global-toast ${feedbackTone}`} role="status"><Icon name={feedbackTone === "success" ? "check" : "bell"} />{feedback}</div>}
    {signIn && <Modal onClose={() => setSignIn(false)}><div className="signin-dialog"><span><Icon name="shield" size={30} /></span><h2>Sign in to continue</h2><p>Log in to Vikka.lk to continue.</p><Button className="full" onClick={() => { setSignIn(false); navigate("auth", { authMode: "register" }) }}>Create an account</Button><Button variant="secondary" className="full" onClick={() => { setSignIn(false); navigate("auth", { authMode: "login" }) }}>Log in</Button><small>Guests can browse listings, prices and general locations, but cannot send requests, save items or post listings.</small></div></Modal>}
    {verificationPrompt && eligibility && <Modal onClose={() => setVerificationPrompt(false)}><div className="signin-dialog"><span><Icon name="shield" size={30} /></span><h2>Confirm your email first</h2><p>Your account cannot send requests until the address is confirmed.</p><EligibilityNotice eligibility={eligibility} title="One step left" onAction={() => { setVerificationPrompt(false); navigate("dashboard", { dashboardSection: "Account Settings" }); }} /><Button variant="secondary" className="full" onClick={() => setVerificationPrompt(false)}>Not now</Button></div></Modal>}
    {requestTarget && services && <RequestDialog listing={requestTarget} service={services.requests} onClose={() => setRequestTarget(null)} />}
  </div></ServicesProvider>;
}
