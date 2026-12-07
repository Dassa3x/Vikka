import { WishlistPage } from "./components/Wishlist";
import { LiveNotifications, LiveNotificationsBell, LiveReviews, UnreadBadge } from "./components/CommunityFeatures";
import { LiveRequests, LiveOverview } from "./components/LiveRequests";
import { LiveListingForm, LiveOwnListings, LiveBrowse, LiveDetail } from "./components/LiveListings";
import { AdminDashboard } from "./components/AdminDashboard";
import { AccountModerationNotice } from "./components/AccountModerationNotice";
import { MarketplaceRulesPanel } from "./components/MarketplaceRulesPanel";
import type { Session } from "@supabase/supabase-js";
import { ChangeEvent, CSSProperties, FormEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode, useCallback, useEffect, useRef, useState } from "react";
import handoffPusher from "./assets/handoff-pusher.png";
import handoffReceiver from "./assets/handoff-receiver.png";
import handoffCarton from "./assets/handoff-carton-illustrated.png";
import heroCampus from "./assets/vikka-hero-campus.webp";
import vikkaLogo from "./assets/vikka-logo.svg";
import vikkaLogoLight from "./assets/vikka-logo-light.svg";
// Import order matters: auth-callback classifies email-link callbacks at
// module load, before the Supabase client is created and consumes (and
// clears) the one-time URL tokens. It reads only callback types and error
// codes — never the tokens themselves.
import {
  authCallback,
  authCallbackErrorMessage,
  confirmationSuccessMessage,
} from "./lib/auth-callback";
import { supabase } from "./lib/supabase";
import { PROFILE_DETAILS_ENABLED, PROFILE_EDITOR_ENABLED } from "./lib/feature-flags";
import {
  fetchEditableProfile,
  fetchEditableProfileAvatarUrl,
  saveEditableProfile,
  validateEditableProfile,
  type EditableProfile,
  type EditableProfileErrors,
} from "./services/profile";
import { PROFILE_PHOTO_BUCKET, PROFILE_PHOTO_URL_TTL_SECONDS } from "./services/profile";
import {
  friendlyAuthErrorMessage,
  isEmailNotConfirmedError,
  validateBirthYear,
  validateCinecIdNumber,
  validateEmailInput,
  validateFacultyName,
  validateFullName,
  validatePassword,
  validatePasswordConfirmation,
  validatePhoneNumber,
  validateTerms,
} from "./lib/validation";

type Page = "home" | "browse" | "detail" | "auth" | "dashboard" | "post" | "admin" | "info";
type AuthMode = "register" | "login" | "forgot" | "sent" | "reset" | "exists";
type BrowseState = { tab: string; query: string; empty: boolean; category: string };
type RouteState = {
  vikka: true;
  index: number;
  page: Page;
  listingId?: number | string;
  authMode?: AuthMode;
  dashboardSection?: string;
  adminSection?: string;
  infoTitle?: string;
  browse?: BrowseState;
};

const defaultBrowse: BrowseState = { tab: "All", query: "", empty: false, category: "All categories" };
const VIKKA_SUPPORT_EMAIL = "vikkalk@gmail.com";
const VIKKA_SUPPORT_PHONE = "+94 74 046 3580";
const VIKKA_SUPPORT_PHONE_TEL = "+94740463580";

export function routeFromHash(hash: string): RouteState {
  const match = /^#\/(home|browse|detail|auth|dashboard|post|admin|info)(?:\/([a-zA-Z0-9-]+))?$/.exec(hash);
  return { vikka: true, index: 0, page: (match?.[1] as Page) ?? "home", ...(match?.[1] === "detail" && match[2] ? { listingId: match[2] } : {}), browse: defaultBrowse };
}
function routeUrl(route: RouteState): string {
  return `#/${route.page}${route.page === "detail" && route.listingId ? `/${encodeURIComponent(route.listingId)}` : ""}`;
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
    northeast: <path d="M7 17 17 7M7 7h10v10" />,
    chevron: <path d="m6 9 6 6 6-6" />,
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
  return <button className={`btn btn-${variant} ${className}`} onClick={onClick} type={type} disabled={disabled || (type === "button" && !onClick)}>{children}</button>;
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

export function navigationFirstName(name: string): string {
  const first = name.trim().split(/\s+/u)[0];
  if (!first || first.includes("@")) return "My account";
  return first.charAt(0).toLocaleUpperCase() + first.slice(1).toLocaleLowerCase();
}

export function Header({ navigate, openBrowse, loggedIn, accountName, isAdmin }: { navigate: (p: Page, state?: Partial<RouteState>) => void; openBrowse: (tab?: string, category?: string) => void; loggedIn: boolean; accountName: string; isAdmin: boolean }) {
  const [open, setOpen] = useState(false);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const accountRef = useRef<HTMLDetailsElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const displayName = navigationFirstName(accountName);
  const categoriesRef = useRef<HTMLDivElement>(null);
  const categoriesButtonRef = useRef<HTMLButtonElement>(null);
  const navItems = [["Rent", "Rent"], ["Buy", "Buy"], ["Exchange", "Exchange"], ["Donate", "Donate"]];
  const categories = [
    ["Electronics & Accessories", "electronics"],
    ["Books & Study Materials", "book"],
    ["Calculators", "calculator"],
    ["Cameras & Accessories", "camera"],
    ["Sports Equipment", "sports"],
    ["Stationery & Art Supplies", "art"],
    ["Hostel Essentials", "furniture"],
    ["Clothing & Accessories", "grid"],
    ["Other", "grid"],
  ];
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (!categoriesRef.current?.contains(event.target as Node)) setCategoriesOpen(false);
      if (accountRef.current && !accountRef.current.contains(event.target as Node)) accountRef.current.open = false;
      if (!headerRef.current?.contains(event.target as Node)) setOpen(false);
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
  return <header ref={headerRef} className="site-header" onKeyDown={event => {
    if (event.key === "Escape" && open) { setOpen(false); setCategoriesOpen(false); menuButtonRef.current?.focus(); }
  }}>
    <div className="nav-wrap">
      <Brand onClick={() => navigate("home")} />
      <nav id="primary-navigation" className={open ? "main-nav open" : "main-nav"} aria-label="Primary">
        <div className="nav-categories" ref={categoriesRef} onKeyDown={handleCategoryKeys}>
          <button ref={categoriesButtonRef} className={`categories-trigger ${categoriesOpen ? "active" : ""}`} aria-expanded={categoriesOpen} aria-controls="categories-menu" onClick={() => setCategoriesOpen(!categoriesOpen)} onKeyDown={(event) => { if (event.key === "ArrowDown") { event.preventDefault(); openCategoriesFromKeyboard(); } }}>Categories <span className="nav-chevron" aria-hidden="true"><Icon name="chevron" size={16} /></span></button>
          <div id="categories-menu" className={`categories-menu ${categoriesOpen ? "open" : ""}`} role="menu" aria-label="Categories">
            {categories.map(([category, icon]) => <button role="menuitem" key={category} onClick={() => { openBrowse("All", category); setCategoriesOpen(false); setOpen(false); }}><span className="nav-category-icon"><Icon name={icon} size={18} /></span><span>{category}</span></button>)}
          </div>
        </div>
        <button className="mobile-post-action" onClick={() => { setOpen(false); navigate(loggedIn ? "post" : "auth", loggedIn ? undefined : { authMode: "register" }); }}>Post an item</button>
        {navItems.map(([item, tab]) => <button key={item} onClick={() => { openBrowse(tab); setOpen(false); }}>{item}</button>)}
        <button onClick={() => { navigate("home"); setOpen(false); window.setTimeout(() => document.querySelector("#how")?.scrollIntoView(), 0); }}>How It Works</button>
      </nav>
      <div className="nav-actions">
        {loggedIn ? isAdmin ? <details ref={accountRef} className="account-navigation" onKeyDown={(event) => { if (event.key === "Escape") { event.currentTarget.open = false; event.currentTarget.querySelector("summary")?.focus(); } }}>
          <summary><Icon name="user" /> <span className="account-name">{displayName}</span> <span className="nav-chevron" aria-hidden="true"><Icon name="chevron" size={16} /></span></summary>
          <div className="account-navigation-links">
            <button onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); navigate("dashboard", { dashboardSection: "Overview" }); }}>My account</button>
            {isAdmin && <button onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); navigate("admin", { adminSection: "Dashboard" }); }}>Admin dashboard</button>}
          </div>
        </details> : <button className="account-direct" onClick={() => navigate("dashboard", { dashboardSection: "Overview" })}><Icon name="user" /><span className="account-name">{displayName}</span></button> : <Button variant="ghost" className="header-login" onClick={() => navigate("auth", { authMode: "login" })}>Log in</Button>}
        <Button onClick={() => loggedIn ? navigate("post") : navigate("auth", { authMode: "register" })}><Icon name="plus" /> Post an item</Button>
        <button ref={menuButtonRef} className="menu-toggle" onClick={() => { setOpen(!open); setCategoriesOpen(false); if (accountRef.current) accountRef.current.open = false; }} aria-controls="primary-navigation" aria-expanded={open}><Icon name={open ? "close" : "menu"} /><span className="sr-only">Menu</span></button>
      </div>
    </div>
  </header>;
}

export function Home({ navigate, openBrowse, onPost }: { navigate: (p: Page, state?: Partial<RouteState>) => void; openBrowse: (tab?: string, category?: string, query?: string) => void; onPost: () => void }) {
  const [query, setQuery] = useState("");
  const waysRef = useRef<HTMLElement>(null);
  const [waysVisible, setWaysVisible] = useState(false);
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
        <Badge tone="verified"><Icon name="shield" size={14} /> Built for the campus community</Badge>
        <h1>Good things deserve a <em>second story.</em></h1>
        <p>Rent, buy, exchange or share what you need—within a campus community you can trust.</p>
        <form className="hero-search" onSubmit={(e) => { e.preventDefault(); openBrowse("All", "All categories", query.trim()); }}>
          <Icon name="search" /><input aria-label="Search items" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search cameras, calculators, books and more" /><Button type="submit">Search</Button>
        </form>
        <div className="hero-actions"><Button onClick={() => openBrowse()}>Browse items <Icon name="arrow" /></Button><Button variant="secondary" onClick={onPost}>Post an item</Button></div>
        <div className="trust-row"><span><Icon name="check" /> Email-verified accounts</span><span><Icon name="check" /> No hidden fees</span><span><Icon name="check" /> Contact stays private</span></div>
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
          <img src={photos.headphones} alt="Illustrative headphones" className="collage-small" />
        </div>
        <div className="collage-float collage-small-wrap bottom">
          <img src={photos.laptop} alt="Illustrative laptop stand" className="collage-small" />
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
            </span>
          </button>
        ))}
      </div>
    </section>

    <section className="section">
      <div className="section-heading"><div><span className="eyebrow">Fresh on campus</span><h2>Worth a closer look</h2></div><Button variant="ghost" onClick={() => openBrowse()}>See all listings <Icon name="arrow" /></Button></div>
      <LiveBrowse compact openItem={(id) => navigate("detail", { listingId: id })} />
    </section>

    <section className="trust-band">
      <div className="section trust-inner">
        <div className="trust-copy">
          <Badge tone="light">Your safety matters</Badge>
          <h2>Share items.<br />Keep your details private.</h2>
          <p>
            Anyone can browse freely. Only logged-in accounts with a confirmed
            email address can send requests. Your phone number is shared after
            you accept a request.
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
              "Account required",
              "You need a Vikka account to contact an owner. Campus verification is coming soon.",
            ],
            [
              "check",
              "Reviewed listings",
              "New items are checked before they appear in search.",
            ],
            [
              "star",
              "Reviews after exchange",
              "Feedback comes after a completed transaction.",
            ],
            [
              "user",
              "Contact stays private",
              "Phone numbers stay hidden until a request is accepted.",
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
      <div className="steps">{["Find or post an item", "Send or review a request", "Connect after acceptance", "Complete and leave a rating"].map((s, i) => <div key={s}><span>{i + 1}</span><strong>{s}</strong><p>{["Browse approved listings or create one of your own.", "Choose dates, guarantees, or send a short message.", "Contact details stay hidden until both sides agree.", "Confirm the handover and help the community build trust."][i]}</p></div>)}</div>
    </section>
  </main>;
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

export function AuthFlow({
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

  const [recoveryEmail, setRecoveryEmail] = useState("");
  const [recoveryBusy, setRecoveryBusy] = useState(false);

  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [resetBusy, setResetBusy] = useState(false);

  const [unverifiedEmail, setUnverifiedEmail] = useState("");
  const [resendBusy, setResendBusy] = useState(false);

  const handleLogin = async () => {
    if (loginBusy) return;

    const emailProblem = validateEmailInput(loginEmail);
    if (emailProblem) {
      setError(emailProblem);
      return;
    }
    if (!loginPassword) {
      setError("Enter your password.");
      return;
    }

    setError("");
    setNotice("");
    setUnverifiedEmail("");
    setLoginBusy(true);

    try {
      const { data, error: loginError } = await supabase.auth.signInWithPassword({
        email: loginEmail.trim(),
        password: loginPassword,
      });

      if (loginError) {
        // Unverified accounts get an actionable message plus a resend option.
        setUnverifiedEmail(isEmailNotConfirmedError(loginError) ? loginEmail.trim() : "");
        setError(friendlyAuthErrorMessage(loginError, "Could not log in. Please try again."));
        return;
      }

      if (!data.session) {
        // Supabase enforces email confirmation server-side
        // (mailer_allow_unverified_email_sign_ins is off), so a session-less
        // result means the address still needs confirming.
        setUnverifiedEmail(loginEmail.trim());
        setError("Your email address is not confirmed yet. Open the confirmation link we sent you, or request a new email below.");
        return;
      }

      setLoginPassword("");
      done();
    } catch {
      setError("Could not log in. Please check your connection and try again.");
    } finally {
      setLoginBusy(false);
    }
  };

  /** Requests a fresh confirmation email for a registered address. */
  const resendConfirmationEmail = async (email: string) => {
    if (resendBusy) return;

    const problem = validateEmailInput(email);
    if (problem) {
      setError(problem);
      return;
    }

    setError("");
    setNotice("");
    setResendBusy(true);

    try {
      const { error: resendError } = await supabase.auth.resend({
        type: "signup",
        email: email.trim(),
      });

      if (resendError) {
        setError(friendlyAuthErrorMessage(resendError, "Could not resend the confirmation email. Please try again."));
        return;
      }

      setNotice("New confirmation email sent — check your inbox and spam folder again.");
    } catch {
      setError("Could not resend the confirmation email. Please check your connection and try again.");
    } finally {
      setResendBusy(false);
    }
  };

  const submitEmail = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (signupBusy) return;

    const form = new FormData(e.currentTarget);
    const fullName = String(form.get("full_name") ?? "").trim();
    const phoneNumber = String(form.get("phone_number") ?? "").trim();
    const birthYear = String(form.get("birth_year") ?? "").trim();
    const facultyName = String(form.get("faculty_name") ?? "").trim();
    const cinecIdNumber = String(form.get("cinec_id_number") ?? "").trim();
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const confirmPassword = String(form.get("confirmPassword") ?? "");
    const termsAccepted = form.get("terms") === "on";

    // Any valid email address is allowed — personal or campus. No domain
    // restrictions are applied here or anywhere else in the client.
    const profileDetailsProblem = PROFILE_DETAILS_ENABLED
      ? validatePhoneNumber(phoneNumber) ??
        validateBirthYear(birthYear) ??
        validateFacultyName(facultyName) ??
        validateCinecIdNumber(cinecIdNumber)
      : null;
    const problem =
      validateFullName(fullName) ??
      profileDetailsProblem ??
      validateEmailInput(email) ??
      validatePassword(password) ??
      validatePasswordConfirmation(password, confirmPassword) ??
      validateTerms(termsAccepted);
    if (problem) {
      setError(problem);
      return;
    }

    setError("");
    setNotice("");
    setSignupBusy(true);

    try {
      const { data, error: signupError } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/`,
          // The database trigger creates the profile and assigns the default
          // 'buyer' role. The client never sets roles. Profile fields remain
          // protected by the existing profile grants and RLS policies.
          data: {
            full_name: fullName,
            ...(PROFILE_DETAILS_ENABLED
              ? {
                  phone_number: phoneNumber,
                  birth_year: Number(birthYear),
                  faculty_name: facultyName,
                  cinec_id_number: cinecIdNumber,
                }
              : {}),
          },
        },
      });

      if (signupError) {
        setError(friendlyAuthErrorMessage(signupError, "Could not create your account. Please try again."));
        return;
      }

      // Supabase fakes success for an email that already has an account
      // (enumeration protection): the returned user then carries no identity
      // links and NO confirmation email is sent. Point the user at log in /
      // password reset instead of pretending a confirmation mail arrived.
      const identities = (data.user as { identities?: unknown } | null)?.identities;
      if (Array.isArray(identities) && identities.length === 0) {
        setSignupEmail(email);
        setMode("exists");
        return;
      }

      // Email confirmation is mandatory on this project, so Supabase returns
      // no session here. If auto-confirm is ever enabled, land safely anyway.
      if (data.session) {
        done();
        return;
      }

      setSignupEmail(email);
      setStep(2);
    } catch {
      setError("Could not create your account. Please check your connection and try again.");
    } finally {
      setSignupBusy(false);
    }
  };

  const requestPasswordReset = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (recoveryBusy) return;

    const emailProblem = validateEmailInput(recoveryEmail);
    if (emailProblem) {
      setError(emailProblem);
      return;
    }

    setError("");
    setRecoveryBusy(true);

    try {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(
        recoveryEmail.trim(),
        { redirectTo: `${window.location.origin}/` }
      );

      if (resetError) {
        setError(friendlyAuthErrorMessage(resetError, "Could not send the reset link. Please try again."));
        return;
      }

      // Neutral success: never reveal whether the account exists.
      setMode("sent");
    } catch {
      setError("Could not send the reset link. Please try again.");
    } finally {
      setRecoveryBusy(false);
    }
  };

  const saveNewPassword = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (resetBusy) return;

    const problem =
      validatePassword(newPassword) ??
      validatePasswordConfirmation(newPassword, confirmNewPassword);
    if (problem) {
      setError(problem);
      return;
    }

    // A recovery link creates a real Supabase session. Without one the
    // password change must be refused (expired/invalid link or tampering).
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      setError("This reset session has expired. Request a new reset link.");
      setMode("forgot");
      return;
    }

    setError("");
    setResetBusy(true);

    try {
      const { error: changeError } = await supabase.auth.updateUser({
        password: newPassword,
      });

      if (changeError) {
        setError(friendlyAuthErrorMessage(changeError, "Could not update the password. Please try again."));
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
    mode === "exists"
      ? "Back to register"
      : mode === "forgot" || mode === "sent"
        ? "Log in"
        : mode === "register" && step > 1
          ? "Previous step"
          : "Back";

  const handleAuthBack = () => {
    if (mode === "exists") {
      setMode("register");
      setStep(1);
    } else if (mode === "forgot" || mode === "sent") {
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
            Email address
            <input
              type="email"
              required
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
              autoComplete="email"
              placeholder="name@example.com"
              aria-invalid={!!error}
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

          {unverifiedEmail && (
            <Button
              variant="secondary"
              className="full"
              disabled={resendBusy || loginBusy}
              onClick={() => void resendConfirmationEmail(unverifiedEmail)}
            >
              {resendBusy ? "Sending..." : "Resend confirmation email"}
            </Button>
          )}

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
    ) : mode === "exists" ? (
      <Success
        icon="user"
        title="This email already has an account"
        copy="No confirmation email is sent for an address that is already registered. Log in with your password, or reset it if you don’t remember it."
      >
        <Button className="full" onClick={() => setMode("login")}>
          Go to log in
        </Button>
        <Button
          variant="secondary"
          className="full"
          onClick={() => {
            setRecoveryEmail(signupEmail);
            setMode("forgot");
          }}
        >
          Reset password
        </Button>
      </Success>
    ) : null;

  return (
    <main className="auth-page">
      <div className="auth-art">
        <Brand onClick={onHome} />
        <div>
          <Badge tone="light">Campus community</Badge>
          <h1>Start your next campus exchange.</h1>
          <p>Useful things, trusted people, and a little less waste.</p>
          <p className="auth-art-note">
            Campus verification – Coming soon. Any valid email address can
            join; you confirm your address by email.
          </p>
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

                  {PROFILE_DETAILS_ENABLED && <>
                    <label>
                      Phone number
                      <input
                        name="phone_number"
                        type="tel"
                        required
                        maxLength={40}
                        autoComplete="tel"
                        placeholder="0712 345 678"
                      />
                      <small className="password-guide">
                        Sri Lankan number; format-checked but not independently verified.
                      </small>
                    </label>

                    <label>
                      Birth year
                      <input
                        name="birth_year"
                        type="number"
                        required
                        min={1900}
                        max={new Date().getFullYear()}
                        step={1}
                        inputMode="numeric"
                        placeholder="2002"
                      />
                    </label>

                    <label>
                      Faculty name
                      <input
                        name="faculty_name"
                        type="text"
                        required
                        maxLength={120}
                        autoComplete="organization-title"
                        placeholder="Your faculty"
                      />
                    </label>

                    <label>
                      CINEC ID number
                      <input
                        name="cinec_id_number"
                        type="text"
                        required
                        maxLength={80}
                        autoComplete="off"
                        placeholder="Your CINEC ID number"
                      />
                      <small className="password-guide">
                        Saved privately; this does not verify student identity.
                      </small>
                    </label>
                  </>}

                  <label>
                    Email address
                    <input
                      name="email"
                      type="email"
                      required
                      placeholder="name@example.com"
                    />
                    <small className="password-guide">
                      Use your personal or campus email address.
                    </small>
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
                    <input type="checkbox" name="terms" required />
                    I agree to the Terms and Privacy Policy.
                  </label>

                  {error && <p className="error-text" role="alert">{error}</p>}

                  <Button type="submit" className="full" disabled={signupBusy}>
                    {signupBusy ? "Creating account..." : <>Create account <Icon name="arrow" /></>}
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
                <p>
                  Open that link to activate your account, then log in here.
                  If it doesn’t arrive within a few minutes, check your spam
                  folder or request a new email.
                </p>
                {notice && <p role="status">{notice}</p>}
                {error && (
                  <p className="error-text" role="alert">
                    {error}
                  </p>
                )}
                <Button
                  className="full"
                  disabled={resendBusy}
                  onClick={() => void resendConfirmationEmail(signupEmail)}
                >
                  {resendBusy ? "Sending..." : "Resend confirmation email"}
                </Button>
                <Button variant="secondary" className="full" onClick={() => setMode("login")}>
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

export function Dashboard({
  section,
  navigate,
  onSection,
  onPost,
  accountEmail,
  accountName,
  onLogout,
  onAccountNameChange = () => {},
  isAdmin = false,
}: {
  section: string;
  navigate: (p: Page, state?: Partial<RouteState>) => void;
  onSection: (section: string) => void;
  onPost: () => void;
  accountEmail: string;
  accountName: string;
  onLogout: () => void;
  onAccountNameChange?: (name: string) => void;
  isAdmin?: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const avatarUpdateGeneration = useRef(0);
  const onAvatarUrlChange = useCallback((url: string | null) => {
    avatarUpdateGeneration.current += 1;
    setAvatarUrl(url);
  }, []);
  const initials =
    accountName.trim().split(/\s+/).filter(Boolean).slice(0, 2)
      .map((part) => part[0].toUpperCase()).join("") ||
    accountEmail.slice(0, 2).toUpperCase();

  useEffect(() => {
    if (!PROFILE_EDITOR_ENABLED) return;
    let active = true;
    const startGeneration = avatarUpdateGeneration.current;
    void fetchEditableProfileAvatarUrl(supabase).then((url) => {
      if (active && avatarUpdateGeneration.current === startGeneration) setAvatarUrl(url);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!PROFILE_EDITOR_ENABLED || !avatarUrl) return;
    let active = true;
    const timer = window.setInterval(() => {
      void fetchEditableProfileAvatarUrl(supabase).then((url) => {
        if (active && url) onAvatarUrlChange(url);
      });
    }, PROFILE_PHOTO_URL_TTL_SECONDS * 800);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [avatarUrl, onAvatarUrlChange]);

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

          <button
            type="button"
            className={`portal-profile ${section === "Account Settings" ? "active" : ""}`}
            aria-label="Edit your profile"
            aria-current={section === "Account Settings" ? "page" : undefined}
            onClick={() => {
              onSection("Account Settings");
              setMenuOpen(false);
            }}
          >
            <span className="avatar" aria-hidden="true">
              {avatarUrl ? <img src={avatarUrl} alt="" /> : initials}
            </span>
            <div>
              <strong>{accountName || "Your account"}</strong>
              <small>Account</small>
            </div>
          </button>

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

                    {item.label === "Notifications" && (
                      <UnreadBadge />
                    )}
                  </button>
                ))}
              </div>
            ))}
            {isAdmin && <button type="button" onClick={() => navigate("admin", { adminSection: "Dashboard" })}><span className="portal-nav-icon"><Icon name="shield" size={18} /></span><span>Admin dashboard</span></button>}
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
          <LiveOverview onSection={onSection} />
        ) : section === "Notifications" ? (
          <LiveNotifications
            onRequests={() => onSection("All Requests")}
            onListings={() => onSection("My Listings")}
            onReviewListing={isAdmin ? () => navigate("admin", { adminSection: "Listing Approval" }) : undefined}
          />
        ) : section === "Reviews" ? (
          <LiveReviews />
        ) : section === "Wishlist" ? (
          <WishlistPage openItem={id => navigate("detail", { listingId: id })} browse={() => navigate("browse")} onLogin={() => navigate("auth", { authMode: "login" })} />
        ) : section === "My Listings" ? (
          <LiveOwnListings />
        ) : ["All Requests", "Requests Sent", "Requests Received", "Rental Bookings", "Purchases", "Exchange Offers", "Donation Requests"].includes(section) ? (
          <LiveRequests key={section} section={section} />
        ) : section === "Account Settings" ? (
          <AccountSettings
            accountName={accountName}
            accountEmail={accountEmail}
            onNameSaved={onAccountNameChange}
            onAvatarUrlChange={onAvatarUrlChange}
          />
        ) : (
          <section className="panel"><h2>Section unavailable</h2><p>Choose a section from the menu to view your real activity.</p><Button onClick={() => onSection("Overview")}>Back to overview</Button></section>
        )}
      </section>
    </main>
  );
}

function AccountSettings({
  accountName,
  accountEmail,
  onNameSaved,
  onAvatarUrlChange,
}: {
  accountName: string;
  accountEmail: string;
  onNameSaved: (name: string) => void;
  onAvatarUrlChange: (url: string | null) => void;
}) {
  return PROFILE_EDITOR_ENABLED ? (
    <EditableAccountSettings
      accountName={accountName}
      accountEmail={accountEmail}
      onNameSaved={onNameSaved}
      onAvatarUrlChange={onAvatarUrlChange}
    />
  ) : (
    <LegacyAccountSettings accountName={accountName} accountEmail={accountEmail} onNameSaved={onNameSaved} />
  );
}

function LegacyAccountSettings({
  accountName,
  accountEmail,
  onNameSaved,
}: {
  accountName: string;
  accountEmail: string;
  onNameSaved: (name: string) => void;
}) {
  const [name, setName] = useState(accountName);
  const [saving, setSaving] = useState(false);
  const saveLock = useRef(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    setName(accountName);
  }, [accountName]);

  const saveName = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const nextName = name.trim();
    if (saveLock.current) return;
    const problem = validateFullName(nextName);
    if (problem) { setMessage(problem); return; }
    saveLock.current = true;

    setSaving(true);
    setMessage("");

    try {
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError || !user) {
        setMessage("Please log in again.");
        return;
      }

      const { error: profileError } = await supabase
        .from("profiles")
        .update({ full_name: nextName })
        .eq("id", user.id)
        .select("id")
        .single();

      if (profileError) {
        setMessage(profileError.message);
        return;
      }

      const { error: authError } = await supabase.auth.updateUser({
        data: { full_name: nextName },
      });

      if (authError) {
        setMessage(`Profile saved, but display name could not update: ${authError.message}`);
        return;
      }

      onNameSaved(nextName);
      setMessage("Name saved.");
    } catch {
      setMessage("Could not save your name. Please try again.");
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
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
        <p><strong>Email:</strong> {accountEmail}</p>
        <p>Registration number and account role are managed separately.</p>
        {message && <p role="status">{message}</p>}
        <Button type="submit" disabled={saving}>
          {saving ? "Saving..." : "Save name"}
        </Button>
      </form>
    </div>
  );
}

function EditableAccountSettings({
  accountName,
  accountEmail,
  onNameSaved,
  onAvatarUrlChange,
}: {
  accountName: string;
  accountEmail: string;
  onNameSaved: (name: string) => void;
  onAvatarUrlChange: (url: string | null) => void;
}) {
  const [profile, setProfile] = useState<EditableProfile>(() => ({
    fullName: accountName,
    phoneNumber: "",
    birthYear: "",
    facultyName: "",
    cinecIdNumber: "",
    livingAddress: "",
    avatarPath: null,
  }));
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [clearPhoto, setClearPhoto] = useState(false);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<EditableProfileErrors>({});
  const [photoError, setPhotoError] = useState("");
  const [message, setMessage] = useState("");
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileLoadError, setProfileLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const saveLock = useRef(false);
  const photoInput = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    setProfileLoading(true);
    setProfileLoadError(false);
    setMessage("");

    void fetchEditableProfile(supabase).then((result) => {
      if (!active) return;
      if (result.error) {
        setProfileLoadError(true);
        setMessage(result.error.message);
      } else {
        setProfile(result.data.profile);
        setAvatarUrl(result.data.avatarUrl);
        onAvatarUrlChange(result.data.avatarUrl);
        setMessage(result.data.photoWarning ?? "");
      }
      setProfileLoading(false);
    });

    return () => { active = false; };
  }, [loadAttempt, onAvatarUrlChange]);

  useEffect(() => {
    if (!photoFile) {
      setPhotoPreview(null);
      return;
    }
    const preview = URL.createObjectURL(photoFile);
    setPhotoPreview(preview);
    return () => URL.revokeObjectURL(preview);
  }, [photoFile]);

  const setField = (field: keyof Omit<EditableProfile, "avatarPath">, value: string) => {
    setProfile((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => ({ ...current, [field]: undefined }));
  };

  const onPhotoSelected = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    setPhotoFile(file);
    setClearPhoto(false);
    setPhotoError("");
    setMessage("");
  };

  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saveLock.current || profileLoading || profileLoadError) return;
    const draft = {
      fullName: profile.fullName,
      phoneNumber: profile.phoneNumber,
      birthYear: profile.birthYear,
      facultyName: profile.facultyName,
      cinecIdNumber: profile.cinecIdNumber,
      livingAddress: profile.livingAddress,
    };
    const errors = validateEditableProfile(draft);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setMessage("Check the highlighted profile details.");
      return;
    }

    saveLock.current = true;
    setSaving(true);
    setMessage("");
    setPhotoError("");

    try {
      const result = await saveEditableProfile(supabase, draft, {
        currentAvatarPath: profile.avatarPath,
        photoFile,
        clearPhoto,
      });
      if (result.error) {
        setMessage(result.error.message);
        if (result.error.fields) setFieldErrors(result.error.fields as EditableProfileErrors);
        if (result.error.code === "invalid_photo") setPhotoError(result.error.message);
        return;
      }

      let warning = result.data.warning;
      if (result.data.avatarPath !== profile.avatarPath) {
        if (!result.data.avatarPath) {
          setAvatarUrl(null);
          onAvatarUrlChange(null);
        } else {
          setAvatarUrl(null);
          onAvatarUrlChange(null);
          try {
            const { data: signedPhoto, error: signedPhotoError } = await supabase.storage
              .from(PROFILE_PHOTO_BUCKET)
              .createSignedUrl(result.data.avatarPath, PROFILE_PHOTO_URL_TTL_SECONDS);
            if (signedPhotoError || !signedPhoto?.signedUrl) {
              warning ??= "Your profile was saved, but the new photo preview could not be refreshed.";
            } else {
              setAvatarUrl(signedPhoto.signedUrl);
              onAvatarUrlChange(signedPhoto.signedUrl);
            }
          } catch {
            warning ??= "Your profile was saved, but the new photo preview could not be refreshed.";
          }
        }
      }

      setProfile((current) => ({
        ...current,
        fullName: draft.fullName.trim(),
        phoneNumber: draft.phoneNumber.trim(),
        birthYear: draft.birthYear.trim(),
        facultyName: draft.facultyName.trim(),
        cinecIdNumber: draft.cinecIdNumber.trim(),
        livingAddress: draft.livingAddress.trim(),
        avatarPath: result.data.avatarPath,
      }));
      setPhotoFile(null);
      setClearPhoto(false);
      if (photoInput.current) photoInput.current.value = "";
      onNameSaved(draft.fullName.trim());
      setFieldErrors({});
      setPhotoError("");
      setMessage(warning ?? "Profile saved.");
    } catch {
      setMessage("Could not save your profile. Please try again.");
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  };

  const initials = profile.fullName.trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((part) => part[0].toUpperCase()).join("") || accountEmail.slice(0, 2).toUpperCase();
  const visiblePhoto = photoPreview ?? (clearPhoto ? null : avatarUrl);

  return (
    <div className="dashboard-columns">
      <form className="panel form-stack profile-editor" onSubmit={saveProfile}>
        <div>
          <span className="eyebrow">Your account</span>
          <h2>Profile & privacy</h2>
          <p>Keep your account details current. Phone number and CINEC ID are required; your living address stays private.</p>
        </div>
        {profileLoading && <p role="status">Loading your profile…</p>}
        {profileLoadError && (
          <button type="button" className="profile-retry" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
            Try loading your profile again
          </button>
        )}
        <fieldset className="profile-edit-fields" disabled={profileLoading || profileLoadError || saving}>
          <div className="profile-photo-row">
            <div className="profile-photo-preview" aria-label="Profile photo preview">
              {visiblePhoto
                ? <img src={visiblePhoto} alt="Profile" />
                : <span aria-hidden="true">{initials}</span>}
            </div>
            <div className="profile-photo-actions">
              <strong>Profile photo</strong>
              <small>JPG or PNG, up to 5 MB. Your photo is private to your account.</small>
              <label className="profile-photo-upload">
                Choose photo
                <input ref={photoInput} type="file" accept="image/jpeg,image/png" onChange={onPhotoSelected} />
              </label>
              {photoFile && (
                <button type="button" className="profile-text-button" onClick={() => {
                  setPhotoFile(null);
                  setClearPhoto(false);
                  setPhotoError("");
                  if (photoInput.current) photoInput.current.value = "";
                }}>Discard selected photo</button>
              )}
              {!photoFile && profile.avatarPath && (
                clearPhoto
                  ? <button type="button" className="profile-text-button" onClick={() => setClearPhoto(false)}>Keep current photo</button>
                  : <button type="button" className="profile-text-button" onClick={() => setClearPhoto(true)}>Remove photo</button>
              )}
              {photoError && <small className="field-error" role="alert">{photoError}</small>}
            </div>
          </div>
          <div className="profile-editor-fields">
            <label>
              Full name
              <input
                value={profile.fullName}
                onChange={(event) => setField("fullName", event.currentTarget.value)}
                maxLength={100}
                autoComplete="name"
                aria-invalid={Boolean(fieldErrors.fullName)}
                required
              />
              {fieldErrors.fullName && <small className="field-error">{fieldErrors.fullName}</small>}
            </label>
            <label>
              Phone number
              <input
                type="tel"
                value={profile.phoneNumber}
                onChange={(event) => setField("phoneNumber", event.currentTarget.value)}
                placeholder="0712 345 678"
                autoComplete="tel"
                aria-invalid={Boolean(fieldErrors.phoneNumber)}
                required
              />
              <small>Shared with the other participant only after a request is accepted.</small>
              {fieldErrors.phoneNumber && <small className="field-error">{fieldErrors.phoneNumber}</small>}
            </label>
            <label>
              Living address <span className="optional-label">Optional</span>
              <textarea
                value={profile.livingAddress}
                onChange={(event) => setField("livingAddress", event.currentTarget.value)}
                maxLength={300}
                rows={3}
                autoComplete="street-address"
                aria-invalid={Boolean(fieldErrors.livingAddress)}
              />
              <small>Private to your account; it is not shown to other marketplace members.</small>
              {fieldErrors.livingAddress && <small className="field-error">{fieldErrors.livingAddress}</small>}
            </label>
            <label>
              CINEC ID number
              <input
                value={profile.cinecIdNumber}
                onChange={(event) => setField("cinecIdNumber", event.currentTarget.value)}
                maxLength={80}
                aria-invalid={Boolean(fieldErrors.cinecIdNumber)}
                required
              />
              <small>Private to your account and authorized administrators; separate from your registration number.</small>
              {fieldErrors.cinecIdNumber && <small className="field-error">{fieldErrors.cinecIdNumber}</small>}
            </label>
            <label>
              Birth year <span className="optional-label">Optional</span>
              <input
                type="number"
                inputMode="numeric"
                min="1900"
                max={new Date().getFullYear()}
                step="1"
                value={profile.birthYear}
                onChange={(event) => setField("birthYear", event.currentTarget.value)}
                aria-invalid={Boolean(fieldErrors.birthYear)}
              />
              {fieldErrors.birthYear && <small className="field-error">{fieldErrors.birthYear}</small>}
            </label>
            <label>
              Faculty <span className="optional-label">Optional</span>
              <input
                value={profile.facultyName}
                onChange={(event) => setField("facultyName", event.currentTarget.value)}
                maxLength={120}
                aria-invalid={Boolean(fieldErrors.facultyName)}
              />
              {fieldErrors.facultyName && <small className="field-error">{fieldErrors.facultyName}</small>}
            </label>
          </div>
        </fieldset>
        <p><strong>Email:</strong> {accountEmail}</p>
        <p className="profile-privacy-note">Email, account role, and registration number are managed separately. Your CINEC ID is not used as your registration number, and your living address is private to your account.</p>
        {message && <p role={profileLoadError ? "alert" : "status"}>{message}</p>}
        <Button type="submit" disabled={saving || profileLoading || profileLoadError}>
          {saving ? "Saving…" : "Save profile"}
        </Button>
      </form>
    </div>
  );
}

export function Admin({ navigate, section, onSection }: { navigate: (p: Page, state?: Partial<RouteState>) => void; section: string; onSection: (section: string) => void }) {
  const sections = ["Dashboard", "Listing Approval", "Published Listings", "Hidden Listings", "Reports", "Transaction Issues", "Users", "Categories & Rules", "Audit Log", "Notifications"];
  return <main className="portal admin">
    <aside className="portal-side">
      <Brand onClick={() => navigate("home")} />
      <Badge tone="neutral">Admin portal</Badge>
      <nav aria-label="Admin navigation">
        {sections.map(name => <button type="button" key={name} className={section === name ? "active" : ""} aria-current={section === name ? "page" : undefined} onClick={() => onSection(name)}>
          <span>{name}</span>{name === "Notifications" && <UnreadBadge />}
        </button>)}
      </nav>
      <Button variant="ghost" onClick={() => navigate("home")}>← Public marketplace</Button>
    </aside>
    <section className="portal-main">
      <div className="portal-top"><div><span className="eyebrow">Vikka operations</span><h1>{section}</h1></div></div>
      {section === "Notifications"
        ? <LiveNotifications
          onRequests={() => navigate("dashboard", { dashboardSection: "Requests Received" })}
          onListings={() => navigate("dashboard", { dashboardSection: "My Listings" })}
          onReviewListing={() => onSection("Listing Approval")}
        />
        : <AdminDashboard section={section} onSection={onSection} />}
    </section>
  </main>;
}

function AdminAccessDenied({ goHome }: { goHome: () => void }) {
  return (
    <main className="portal admin">
      <section className="portal-main">
        <div className="portal-top">
          <div>
            <span className="eyebrow">Vikka operations</span>
            <h1>Admin access</h1>
          </div>
        </div>
        <div className="panel empty-state">
          <span><Icon name="shield" size={30} /></span>
          <h2>Administrator permissions required</h2>
          <p>
            This area is restricted to administrator accounts. Your account
            does not have admin permissions. Roles are granted only through
            an authorized administrative process and are enforced by the
            database, not by this page.
          </p>
          <Button variant="secondary" onClick={goHome}>Back to marketplace</Button>
        </div>
      </section>
    </main>
  );
}

export function InfoPage({ title, goBack, navigate }: { title: string; goBack: () => void; navigate: (p: Page, state?: Partial<RouteState>) => void }) {
  const content: Record<string, [string, string[]]> = {
    "Safety on Vikka.lk": ["Meet safely, protect your information, and inspect every item before completing an exchange.", ["Meet in a busy campus location.", "Use identity-document custody only if explicitly agreed and permitted by law and the issuing institution. Never copy or upload IDs.", "Contact details appear only after a request is accepted."]],
    "Privacy": ["Your student registration number, phone number, recovery email, and sensitive details are never shown publicly.", ["We use general areas, not permanent addresses.", "Vikka.lk does not request live GPS locations.", "Identity-document images are not accepted."]],
    "Terms": ["Use Vikka.lk respectfully and only for genuine campus transactions.", ["Listings require admin approval.", "Users arrange payment and collection directly.", "Prohibited or misleading listings may be removed."]],
    "Prohibited items": ["Some items cannot be listed in the campus marketplace.", ["Weapons, illegal drugs, and stolen goods", "Student IDs, bank cards, and fake documents", "Prescription medicine, alcohol, tobacco, and counterfeit products"]],
    "Help centre": ["Find help with listings, requests, returns, and account access.", ["Post an item, then track its approval in Dashboard → My Listings.", "Send a request from a listing. Track it in Requests Sent or Requests Received. Contacts appear after acceptance.", "Confirm physical handover only after the exchange happens. For rentals, report return and let the owner confirm receipt.", "Save a listing from its detail page and find it in Dashboard → Wishlist.", "Use Report this listing on a listing, or report an issue from a handed-over/completed request. Reviews are available after completion.", "Use Forgot password on the login page for account recovery."]],
    "Contact": ["Need help using Vikka? Email or call us using the contact details below.", ["Use the in-app report path for transaction issues.", "Request-submission and cancellation confirmations go to the requester’s account email when email delivery is configured. Acceptance, decline, and listing-review updates remain in-app.", "The dashboard remains the source of truth. No SMS or push notifications are used."]],
    "Report this listing": ["Tell the moderation team what is wrong with this listing.", ["Misleading description", "Prohibited or unsafe item", "Duplicate, unavailable, or suspicious listing"]],
    "About Vikka.lk": ["An academic-demo marketplace for renting, buying, exchanging and donating items.", ["Browse approved listings and send requests.", "Users arrange payment and collection directly.", "Campus verification is not currently available."]],
  };
  const [intro, bullets] = content[title] ?? ["This information page is not available.", ["Use the marketplace navigation to find an available page."]];
  return (
    <main className="info-page section">
      <button className="back-link" onClick={goBack}>← Back</button>
      <Badge tone="verified">Vikka.lk guide</Badge>
      <h1>{title}</h1>
      <p className="info-lead">{intro}</p>
      {title === "Terms" ? <MarketplaceRulesPanel section="rules" /> : title === "Prohibited items" ? <MarketplaceRulesPanel section="prohibited" /> : <>
        {title === "Contact" && <section className="panel contact-details-panel" aria-label="Contact details">
          <a className="contact-detail-card" href={`mailto:${VIKKA_SUPPORT_EMAIL}`} aria-label={`Email Vikka.lk support at ${VIKKA_SUPPORT_EMAIL}`}>
            <span>Email</span>
            <strong>{VIKKA_SUPPORT_EMAIL}</strong>
            <small>Email Vikka.lk support</small>
          </a>
          <a className="contact-detail-card" href={`tel:${VIKKA_SUPPORT_PHONE_TEL}`} aria-label={`Call Vikka.lk support at ${VIKKA_SUPPORT_PHONE}`}>
            <span>Phone</span>
            <strong>{VIKKA_SUPPORT_PHONE}</strong>
            <small>Call Vikka.lk support</small>
          </a>
        </section>}
        <section className="panel info-panel">{bullets.map((item) => <div key={item}><Icon name="check" /><span>{item}</span></div>)}</section>
      </>}
      {title === "Report this listing" && <p>Open the actual listing and choose Report this listing to send a report to the admin team.</p>}
      <Button variant="secondary" onClick={() => navigate("home")}>Return home</Button>
    </main>
  );
}

export function Footer({ navigate, openBrowse }: { navigate: (p: Page, state?: Partial<RouteState>) => void; openBrowse: (tab?: string) => void }) {
  return <footer><div className="section footer-grid"><div><Brand onClick={() => navigate("home")} /><p>Rent. Sell. Exchange. Share.<br />A trusted marketplace for campus life.</p></div><div><strong>Marketplace</strong>{["Browse", "Rent", "Buy", "Exchange", "Donate"].map(x => <button onClick={() => openBrowse(x === "Browse" ? "All" : x)} key={x}>{x}</button>)}</div><div><strong>Support</strong>{["How it works", "Safety", "Help centre", "Contact"].map(x => <button onClick={() => x === "How it works" ? (navigate("home"), window.setTimeout(() => document.querySelector("#how")?.scrollIntoView(), 0)) : navigate("info", { infoTitle: x === "Safety" ? "Safety on Vikka.lk" : x })} key={x}>{x}</button>)}</div><div><strong>Legal</strong>{["Terms", "Privacy", "Rental Agreement", "Prohibited items"].map(x => x === "Rental Agreement" ? <a key={x} href="/rental-agreement.html" target="_blank" rel="noopener noreferrer">{x}</a> : <button onClick={() => navigate("info", { infoTitle: x })} key={x}>{x}</button>)}</div></div><div className="footer-bottom section"><span>© 2026 Vikka.lk</span></div></footer>;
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
  const initialRoute: RouteState = window.history.state?.vikka ? window.history.state : routeFromHash(window.location.hash);
  const [route, setRoute] = useState<RouteState>(initialRoute); const [browseState, setBrowseState] = useState<BrowseState>(initialRoute.browse ?? defaultBrowse); const [loggedIn, setLoggedIn] = useState(false); const [feedback, setFeedback] = useState("");
  const [accountEmail, setAccountEmail] = useState("");
  const [accountName, setAccountName] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);
  const [authReady, setAuthReady] = useState(false);

  // Role is read from user_roles (RLS allows each user to read their own
  // row only). Admin capabilities are enforced server-side by the database;
  // this flag only decides what the UI shows. Any failure defaults to
  // non-admin — the frontend is never the source of truth for permissions.
  useEffect(() => {
    let active = true;
    let identityVersion = 0;

    const applySession = (session: Session | null) => {
      setLoggedIn(Boolean(session));
      setAccountEmail(session?.user.email ?? "");
      const version = ++identityVersion;
      const metadata = session?.user.user_metadata;
      const fallbackName = [metadata?.full_name, metadata?.name]
        .find(value => typeof value === "string" && value.trim())?.trim() ?? "";
      setAccountName(fallbackName);
      setIsAdmin(false);
      if (!session) return;
      const userId = session.user.id;
      const current = () => active && version === identityVersion;
      // Defer database work outside the synchronous auth callback. Ignore
      // responses belonging to a previous account or an unmounted app.
      void Promise.resolve().then(async () => {
        try {
          const { data, error } = await supabase.from("user_roles").select("role").eq("user_id", userId).maybeSingle();
          if (current()) setIsAdmin(!error && data?.role === "admin");
        } catch { if (current()) setIsAdmin(false); }
      });
      void Promise.resolve().then(async () => {
        try {
          const { data, error } = await supabase.from("profiles").select("full_name").eq("id", userId).maybeSingle();
          if (current() && !error && typeof data?.full_name === "string" && data.full_name.trim()) {
            setAccountName(data.full_name.trim());
          }
        } catch { /* Keep the session-derived name when profile loading fails. */ }
      });
    };

    // Single subscription; cleaned up below. supabase-js broadcasts auth
    // events across tabs, so sign-out/account switches sync automatically.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (!active) return;

        applySession(session);

        if (event === "PASSWORD_RECOVERY") {
          setRoute((current) => ({
            ...current,
            page: "auth",
            authMode: "reset",
          }));
        }
      }
    );

    // Supabase processes email-link callbacks during initialization. The
    // callback type captured at module load (before the client cleared the
    // one-time URL tokens) still tells us which flow completed, so expired
    // links, confirmations and recovery can be routed and messaged safely.
    void supabase.auth.getSession()
      .then(({ data: { session }, error }) => {
        if (!active) return;

        applySession(session ?? null);

        const callback = authCallback;
        if (callback.kind === "recovery") {
          setRoute((current) => ({
            ...current,
            page: "auth",
            authMode: session && !error ? "reset" : "forgot",
          }));
          if (!session || error) {
            setFeedback("Reset link expired or invalid. Request a new link.");
          }
        } else if ((callback.kind === "confirmation" || callback.kind === "email-change") && session && !error) {
          // Confirmation links sign the user in automatically. Land them on
          // the dashboard with clear feedback instead of a bare homepage.
          setFeedback(
            callback.kind === "confirmation"
              ? confirmationSuccessMessage
              : "Email address confirmed."
          );
          const confirmed: RouteState = { vikka: true, index: 1, page: "dashboard", dashboardSection: "Overview", browse: browseState };
          window.history.pushState(confirmed, "", "#/dashboard");
          setRoute(confirmed);
        } else if (callback.kind === "auth-error") {
          setFeedback(authCallbackErrorMessage(callback));
          setRoute((current) => ({ ...current, page: "auth", authMode: "login" }));
        }
      })
      .catch(() => {
        if (!active) return;

        if (authCallback.kind === "recovery") {
          setRoute((current) => ({ ...current, page: "auth", authMode: "forgot" }));
          setFeedback("Could not open the reset link. Request a new one.");
        } else if (authCallback.kind) {
          setRoute((current) => ({ ...current, page: "auth", authMode: "login" }));
          setFeedback("We couldn't verify that link. Request a new one.");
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
  const [loading, setLoading] = useState(true);
  const [loadingLeaving, setLoadingLeaving] = useState(false);
  const [loadingProgress, setLoadingProgress] = useState(8);
  const [loadingMessage, setLoadingMessage] = useState("Warming up your campus marketplace...");

  const page = route.page;
  const navigate = useCallback((nextPage: Page, state: Partial<RouteState> = {}) => {
    const next: RouteState = { ...route, ...state, vikka: true, index: route.index + 1, page: nextPage, browse: state.browse ?? browseState };
    window.history.pushState(next, "", routeUrl(next));
    setRoute(next);
    window.scrollTo(0, 0);
  }, [route, browseState]);
  const goBack = useCallback((fallback: Page = "home") => route.index > 0 ? window.history.back() : navigate(fallback), [route.index, navigate]);
  const handleLogout = async () => {
    const { error } = await supabase.auth.signOut();

    if (error) {
      window.alert(`Could not log out: ${error.message}`);
      return;
    }

    navigate("home");
  };
  useEffect(() => {
    if (!authReady) return;

    window.history.replaceState(
      { ...route, browse: browseState },
      "",
      routeUrl(route)
    );
  }, [authReady, route, browseState]);
  // Route guards (UI layer only — Supabase session + RLS remain the real
  // enforcement). Logged-out visitors are sent to the login page instead of
  // seeing protected screens, and logged-in users are kept off the auth
  // pages unless they are mid password-recovery.
  useEffect(() => {
    if (!authReady) return;

    if ((page === "dashboard" || page === "post" || page === "admin") && !loggedIn) {
      setFeedback("Please log in to continue.");
      const target: RouteState = { vikka: true, index: route.index + 1, page: "auth", authMode: "login", browse: browseState };
      window.history.pushState(target, "", "#/auth");
      setRoute(target);
      return;
    }

    if (page === "auth" && loggedIn && (route.authMode ?? "register") !== "reset") {
      const target: RouteState = { vikka: true, index: route.index + 1, page: "dashboard", dashboardSection: "Overview", browse: browseState };
      window.history.pushState(target, "", "#/dashboard");
      setRoute(target);
    }
  }, [authReady, loggedIn, page, route]);
  useEffect(() => {
    const onPop = (event: PopStateEvent) => { const next: RouteState = event.state?.vikka ? event.state : routeFromHash(window.location.hash); setRoute(next); setBrowseState(next.browse ?? defaultBrowse); };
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

  const openBrowse = (tab = "All", category = "All categories", query = "") => { const next = { ...browseState, tab, category, query, empty: false }; setBrowseState(next); navigate("browse", { browse: next }); };
  let pageContent: ReactNode;
  if (page === "home") pageContent = <Home navigate={navigate} openBrowse={openBrowse} onPost={() => loggedIn ? navigate("post") : navigate("auth", { authMode: "login" })} />;
  else if (page === "browse") pageContent = <LiveBrowse key={`${browseState.tab}:${browseState.category}:${browseState.query}`} openItem={(id) => navigate("detail", { listingId: id })} initialType={browseState.tab} initialCategory={browseState.category} initialSearch={browseState.query} />;
  else if (page === "detail") pageContent = <LiveDetail id={String(route.listingId ?? "")} back={() => goBack("browse")} onLogin={() => navigate("auth", { authMode: "login" })} />;
  else if (page === "auth") pageContent = <AuthFlow mode={route.authMode ?? "register"} setMode={(authMode) => setRoute(current => ({ ...current, authMode }))} goBack={() => goBack("home")} onHome={() => navigate("home")} done={() => { setLoggedIn(true); navigate("dashboard", { dashboardSection: "Overview" }) }} />;
  else if (page === "dashboard") pageContent = (
    <Dashboard
      section={route.dashboardSection ?? "Overview"}
      navigate={navigate}
      onSection={(dashboardSection) => navigate("dashboard", { dashboardSection })}
      onPost={() => navigate("post")}
      accountEmail={accountEmail}
      accountName={accountName}
      onAccountNameChange={setAccountName}
      isAdmin={isAdmin}
      onLogout={() => void handleLogout()}
    />
  );
  else if (page === "post") pageContent = <LiveListingForm close={() => navigate("dashboard", { dashboardSection: "My Listings" })} />;
  else if (page === "admin") pageContent = !loggedIn ? null : isAdmin ? (
    <Admin navigate={navigate} section={route.adminSection ?? "Dashboard"} onSection={(adminSection) => navigate("admin", { adminSection })} />
  ) : (
    <AdminAccessDenied goHome={() => navigate("home")} />
  );
  else pageContent = <InfoPage title={route.infoTitle ?? "About Vikka.lk"} goBack={() => goBack("home")} navigate={navigate} />;
  const standalone = page === "auth" || page === "dashboard" || page === "post" || page === "admin";
  return <div className="app">
    {loading && <div className={loadingLeaving ? "vikka-loader is-leaving" : "vikka-loader"}><VikkaLoadingScreen progress={loadingProgress} message={loadingMessage} /></div>}
    {!standalone && <Header navigate={navigate} openBrowse={openBrowse} loggedIn={loggedIn} accountName={accountName} isAdmin={isAdmin} />}
    {loggedIn && <AccountModerationNotice />}
    {pageContent}
    {page === "home" && loggedIn && <LiveNotificationsBell
      onReviewListing={() => isAdmin
        ? navigate("admin", { adminSection: "Listing Approval" })
        : navigate("dashboard", { dashboardSection: "Notifications" })}
      onViewAll={() => isAdmin
        ? navigate("admin", { adminSection: "Notifications" })
        : navigate("dashboard", { dashboardSection: "Notifications" })}
    />}
    {!standalone && <Footer navigate={navigate} openBrowse={openBrowse} />}
    {feedback && <div className="global-toast" role="status"><Icon name="check" />{feedback}</div>}
  </div>;
}
