import { LiveListingForm, LiveOwnListings, LiveBrowse, LiveDetail, LiveAdminListings } from "./components/LiveListings";
import type { Session } from "@supabase/supabase-js";
import { CSSProperties, FormEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode, useCallback, useEffect, useRef, useState } from "react";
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
import {
  friendlyAuthErrorMessage,
  isEmailNotConfirmedError,
  validateEmailInput,
  validateFullName,
  validatePassword,
  validatePasswordConfirmation,
  validateTerms,
} from "./lib/validation";

type Page = "home" | "browse" | "detail" | "auth" | "dashboard" | "post" | "admin" | "info";
type ListingType = "Rent" | "Sell" | "Exchange" | "Donate";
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

export function routeFromHash(hash: string): RouteState {
  const match = /^#\/(home|browse|detail|auth|dashboard|post|admin|info)(?:\/([a-zA-Z0-9-]+))?$/.exec(hash);
  return { vikka: true, index: 0, page: (match?.[1] as Page) ?? "home", ...(match?.[1] === "detail" && match[2] ? { listingId: match[2] } : {}), browse: defaultBrowse };
}
function routeUrl(route: RouteState): string {
  return `#/${route.page}${route.page === "detail" && route.listingId ? `/${encodeURIComponent(route.listingId)}` : ""}`;
}


function demoFeedback(message: string) {
  window.dispatchEvent(new CustomEvent("vikka:feedback", { detail: message }));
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

const listings = [
  { id: 1, type: "Rent" as ListingType, category: "Cameras", title: "Canon EOS 80D camera kit", price: "Rs. 750 / day", condition: "Excellent", location: "CINEC Campus", rating: "4.9", image: photos.camera },
  { id: 2, type: "Sell" as ListingType, category: "Calculators", title: "Casio scientific calculator", price: "Rs. 4,500", condition: "Like new", location: "Malabe", rating: "4.8", image: photos.tech },
  { id: 3, type: "Exchange" as ListingType, category: "Electronics", title: "Noise-cancelling headphones", price: "Looking for: Mini projector", condition: "Good", location: "CINEC Hostel", rating: "4.7", image: photos.headphones },
  { id: 4, type: "Donate" as ListingType, category: "Books & Notes", title: "First-year engineering notes", price: "Free", condition: "Good", location: "Kaduwela", rating: "5.0", image: photos.desk },
  { id: 5, type: "Sell" as ListingType, category: "Electronics", title: "Aluminium laptop stand", price: "Rs. 3,200 · Negotiable", condition: "Excellent", location: "Millennium City", rating: "4.6", image: photos.laptop },
  { id: 6, type: "Rent" as ListingType, category: "Cameras", title: "50mm portrait lens", price: "Rs. 500 / day", condition: "Excellent", location: "Malabe", rating: "4.9", image: photos.lens },
];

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
  const fallback = type === "button" ? () => demoFeedback("This prototype action is ready for backend integration.") : undefined;
  return <button className={`btn btn-${variant} ${className}`} onClick={onClick ?? fallback} type={type} disabled={disabled}>{children}</button>;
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

export function Header({ navigate, openBrowse, loggedIn, accountName, isAdmin }: { navigate: (p: Page, state?: Partial<RouteState>) => void; openBrowse: (tab?: string, category?: string) => void; loggedIn: boolean; accountName: string; isAdmin: boolean }) {
  const [open, setOpen] = useState(false);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const categoriesRef = useRef<HTMLDivElement>(null);
  const categoriesButtonRef = useRef<HTMLButtonElement>(null);
  const navItems = [["Rent", "Rent"], ["Buy", "Buy"], ["Exchange", "Exchange"], ["Donate", "Donate"]];
  const categories = [
    ["Electronics", "electronics"],
    ["Books & Notes", "book"],
    ["Calculators", "calculator"],
    ["Cameras", "camera"],
    ["Sports Equipment", "sports"],
    ["Art & Design", "art"],
    ["Furniture", "furniture"],
    ["Other", "grid"],
  ];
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
            {categories.map(([category, icon]) => <button role="menuitem" key={category} onClick={() => { openBrowse("All", category); setCategoriesOpen(false); setOpen(false); }}><span className="nav-category-icon"><Icon name={icon} size={18} /></span><span>{category}</span></button>)}
          </div>
        </div>
        {navItems.map(([item, tab]) => <button key={item} onClick={() => { openBrowse(tab); setOpen(false); }}>{item}</button>)}
        <button onClick={() => { navigate("home"); setOpen(false); window.setTimeout(() => document.querySelector("#how")?.scrollIntoView(), 0); }}>How It Works</button>
      </nav>
      <div className="nav-actions">
        <Button variant="ghost" className="icon-btn" onClick={() => openBrowse()}><Icon name="search" /><span className="sr-only">Search</span></Button>
        {loggedIn ? <details className="account-navigation" onKeyDown={(event) => { if (event.key === "Escape") { event.currentTarget.open = false; event.currentTarget.querySelector("summary")?.focus(); } }}>
          <summary><Icon name="user" /> {accountName || "Account"} <span aria-hidden="true">⌄</span></summary>
          <div className="account-navigation-links">
            <button onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); navigate("dashboard", { dashboardSection: "Overview" }); }}>My account</button>
            {isAdmin && <button onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); navigate("admin", { adminSection: "Dashboard" }); }}>Admin dashboard</button>}
          </div>
        </details> : <Button variant="ghost" onClick={() => navigate("auth", { authMode: "login" })}>Log in</Button>}
        <Button onClick={() => loggedIn ? navigate("post") : navigate("auth", { authMode: "register" })}><Icon name="plus" /> Post an item</Button>
        <button className="menu-toggle" onClick={() => setOpen(!open)} aria-expanded={open}><Icon name={open ? "close" : "menu"} /><span className="sr-only">Menu</span></button>
      </div>
    </div>
  </header>;
}

function ListingCard({ item, onOpen }: { item: typeof listings[number]; onOpen: (item: typeof listings[number]) => void }) {
  const [saved, setSaved] = useState(false);
  return <article className="listing-card">
    <div className="card-image-wrap">
      <button className="card-image-link" onClick={() => onOpen(item)} aria-label={`View ${item.title}`}>
        <img src={item.image} alt={item.title} className="card-image" />
      </button>
      <Badge tone={item.type.toLowerCase()}>{item.type}</Badge>
      <button className={`save-btn ${saved ? "saved" : ""}`} onClick={() => setSaved(!saved)} aria-label={saved ? "Remove from wishlist" : "Add to wishlist"}><Icon name="heart" /></button>
    </div>
    <button className="card-copy" onClick={() => onOpen(item)}>
      <div className="card-top"><span>{item.condition}</span><span><Icon name="pin" size={15} />{item.location}</span></div>
      <h3>{item.title}</h3>
      <p className="price">{item.price}</p>
      <div className="owner-line"><span className="avatar avatar-sm">KD</span><span>Kasun D.</span><span className="rating">★ {item.rating}</span></div>
    </button>
  </article>;
}

function Home({ navigate, openBrowse, openItem }: { navigate: (p: Page, state?: Partial<RouteState>) => void; openBrowse: (tab?: string, category?: string) => void; openItem: (i: typeof listings[number]) => void }) {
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
        <form className="hero-search" onSubmit={(e) => { e.preventDefault(); openBrowse(); }}>
          <Icon name="search" /><input aria-label="Search items" placeholder="Search cameras, calculators, books and more" /><Button type="submit">Search</Button>
        </form>
        <div className="hero-actions"><Button onClick={() => openBrowse()}>Browse items <Icon name="arrow" /></Button><Button variant="secondary" onClick={() => navigate("auth", { authMode: "register" })}>Post an item</Button></div>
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

function Modal({ children, onClose, wide = false }: { children: ReactNode; onClose: () => void; wide?: boolean }) {
  return <div className="modal-backdrop" role="presentation" onMouseDown={onClose}><div className={`modal ${wide ? "modal-wide" : ""}`} role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}><button className="modal-close" onClick={onClose} aria-label="Close"><Icon name="close" /></button>{children}</div></div>;
}

function RentalFlow({ item, close }: { item: typeof listings[number]; close: () => void }) {
  const [step, setStep] = useState(1);
  const guarantees = ["Show CINEC Student ID at handover", "Verified CINEC student guarantor", "Sign a physical handover acknowledgement"];
  const [guarantee, setGuarantee] = useState("");
  const titles = ["Choose rental dates", "Select a guarantee", "Review your request", "Request sent", "Owner response", "Complete rental", "Rate your experience"];
  return <Modal onClose={close} wide>
    <div className="flow-head"><Badge tone="rent">Rental demo flow</Badge><span>Step {Math.min(step, 7)} of 7</span><h2>{titles[step - 1]}</h2><div className="progress"><span style={{ width: `${step / 7 * 100}%` }} /></div></div>
    {step === 1 && <div className="calendar-layout">
      <div><div className="item-mini"><img src={item.image} alt="" /><div><strong>{item.title}</strong><span>Rs. 750 per day</span></div></div><div className="fake-calendar"><div className="cal-head"><button onClick={() => demoFeedback("Previous month loaded.")}>←</button><strong>October 2026</strong><button onClick={() => demoFeedback("Next month loaded.")}>→</button></div><div className="week">{["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map(d => <b key={d}>{d}</b>)}</div><div className="days">{Array.from({ length: 35 }, (_, i) => <button key={i} onClick={() => demoFeedback("Rental dates updated.")} disabled={i < 3 || (i > 17 && i < 21)} className={i === 12 || i === 14 ? "selected" : i === 13 ? "between" : ""}>{i < 3 ? "" : i - 2}</button>)}</div><div className="cal-legend"><span><i /> Selected dates</span><span><i className="blocked" /> Unavailable</span></div></div></div>
      <div className="booking-summary"><label>Pickup date<input type="text" value="10 Oct 2026" readOnly /></label><label>Return date<input type="text" value="12 Oct 2026" readOnly /></label><div className="cost-row"><span>Rs. 750 × 2 rental days</span><strong>Rs. 1,500</strong></div><div className="cost-row total"><span>Estimated total</span><strong>Rs. 1,500</strong></div><p className="helper">Same-day rentals have a minimum one-day charge. Confirmed bookings block dates; pending requests do not.</p><Button className="full" onClick={() => setStep(2)}>Continue to guarantee <Icon name="arrow" /></Button></div>
    </div>}
    {step === 2 && <div className="flow-body"><p className="lead">Select at least one option you’re willing to provide at handover.</p><div className="choice-list">{guarantees.map((g) => <label className={guarantee === g ? "choice active" : "choice"} key={g}><input type="radio" name="guarantee" checked={guarantee === g} onChange={() => setGuarantee(g)} /><span><strong>{g}</strong><small>Visual confirmation at handover only</small></span></label>)}</div><div className="safety-alert"><Icon name="shield" /><p><strong>Protect your identity documents</strong> Original government identity documents must not be retained, copied, photographed, or uploaded through Vikka.lk.</p></div><Button className="full" disabled={!guarantee} onClick={() => setStep(3)}>Review request</Button></div>}
    {step === 3 && <div className="flow-body"><SummaryRows rows={[["Item", item.title], ["Dates", "10–12 October 2026"], ["Rental period", "2 days"], ["Guarantee", guarantee], ["Estimated total", "Rs. 1,500"]]} /><div className="no-payment"><strong>No payment is collected here.</strong><p>Vikka.lk does not process payments. Payment arrangements are made directly between users.</p></div><Button className="full" onClick={() => setStep(4)}>Submit rental request</Button></div>}
    {step === 4 && <Success icon="check" title="Request sent to Kasun" copy="We’ll notify you when the owner responds. This request does not block the selected dates yet."><p className="deadline">Cancellation available until 14 October, 3:42 PM</p><Button onClick={() => setStep(5)}>Demo owner acceptance</Button></Success>}
    {step === 5 && <Success icon="shield" title="Kasun accepted your request" copy="The confirmed booking now blocks these dates. Contact details are visible to both of you."><div className="contact-card"><span><small>Owner contact</small><strong>077 ••• ••42</strong></span><span><small>Your contact shared</small><strong>071 ••• ••18</strong></span></div><Button onClick={() => setStep(6)}>Continue to return day</Button></Success>}
    {step === 6 && <div className="flow-body"><Badge tone="warning">Return due today</Badge><h3>Ready to return the camera?</h3><p className="lead">Both people must confirm before the transaction is completed. If there’s no response within 48 hours, it is flagged for admin review.</p><SummaryRows rows={[["Return", "Today before 6:00 PM"], ["Handover", "CINEC Campus main entrance"], ["Status", "Owner confirmation pending"]]} /><Button className="full" onClick={() => setStep(7)}>Mark as returned</Button><Button variant="ghost" className="full">Report a problem</Button></div>}
    {step === 7 && <Rating onDone={close} title="How was renting from Kasun?" />}
  </Modal>;
}

function SaleFlow({ item, close }: { item: typeof listings[number]; close: () => void }) {
  const [step, setStep] = useState(1);
  return <Modal onClose={close}>
    <div className="flow-head"><Badge tone="sell">Purchase demo flow</Badge><span>Step {step} of 5</span><h2>{["Request to buy", "Seller response", "Arrange collection", "Confirm purchase", "Rate the seller"][step - 1]}</h2><div className="progress"><span style={{ width: `${step / 5 * 100}%` }} /></div></div>
    {step === 1 && <div className="flow-body"><div className="item-mini"><img src={item.image} alt="" /><div><strong>{item.title}</strong><span>{item.price}</span></div></div><label>Message to seller<textarea defaultValue="Hi, is this still available? I can collect from campus after lectures on Thursday." /></label><div className="no-payment"><strong>Pay directly to the seller</strong><p>Vikka.lk does not process payments or provide delivery.</p></div><Button className="full" onClick={() => setStep(2)}>Send purchase request</Button></div>}
    {step === 2 && <Success icon="check" title="Seller accepted your request" copy="Contact details are now visible to both of you."><div className="contact-card"><span><small>Seller</small><strong>077 ••• ••42</strong></span><span><small>Status</small><strong>Reserved for you</strong></span></div><Button onClick={() => setStep(3)}>Arrange collection</Button></Success>}
    {step === 3 && <div className="flow-body"><Badge tone="warning">Reserved</Badge><h3>Meet safely on campus</h3><p className="lead">Inspect the item before making payment directly to the seller.</p><SummaryRows rows={[["Collection", "CINEC Campus library entrance"], ["Seller", "Kasun Dissanayake"], ["Price", "Rs. 4,500"], ["Payment", "Arrange directly"]]} /><Button className="full" onClick={() => setStep(4)}>Seller marks item sold</Button></div>}
    {step === 4 && <Success icon="check" title="Item marked as sold" copy="Confirm only after you’ve received and inspected the item."><Button onClick={() => setStep(5)}>I received the item</Button></Success>}
    {step === 5 && <Rating onDone={close} title="How was buying from Kasun?" />}
  </Modal>;
}

function SummaryRows({ rows }: { rows: string[][] }) {
  return <div className="summary-rows">{rows.map(([a, b]) => <div key={a}><span>{a}</span><strong>{b}</strong></div>)}</div>;
}

function Success({ icon, title, copy, children }: { icon: string; title: string; copy: string; children?: ReactNode }) {
  return <div className="success-state"><span className="success-icon"><Icon name={icon} size={30} /></span><h3>{title}</h3><p>{copy}</p>{children}</div>;
}

function Rating({ title, onDone }: { title: string; onDone: () => void }) {
  const [rating, setRating] = useState(0); const [done, setDone] = useState(false);
  if (done) return <Success icon="check" title="Review submitted" copy="Thanks for helping students trade with confidence."><Button onClick={onDone}>Done</Button></Success>;
  return <div className="flow-body rating-form"><h3>{title}</h3><p>Your review will be linked to this completed transaction.</p><div className="stars" aria-label="Rating">{[1, 2, 3, 4, 5].map(n => <button className={rating >= n ? "active" : ""} key={n} onClick={() => setRating(n)} aria-label={`${n} stars`}>★</button>)}</div><label>Short review (optional)<textarea placeholder="What went well?" /></label><Button className="full" disabled={!rating} onClick={() => setDone(true)}>Submit review</Button></div>;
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
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const confirmPassword = String(form.get("confirmPassword") ?? "");
    const termsAccepted = form.get("terms") === "on";

    // Any valid email address is allowed — personal or campus. No domain
    // restrictions are applied here or anywhere else in the client.
    const problem =
      validateFullName(fullName) ??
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
          // The database trigger creates the profile (with this name) and
          // assigns the default 'buyer' role. The client never sets roles.
          data: { full_name: fullName },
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

                  <label>
                    Email address
                    <input
                      name="email"
                      type="email"
                      required
                      placeholder="name@example.com"
                      aria-invalid={!!error}
                    />
                    <small className="password-guide">
                      Use your personal or campus email address.
                    </small>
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
                    <input type="checkbox" name="terms" required />
                    I agree to the Terms and Privacy Policy.
                  </label>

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

function Dashboard({
  section,
  navigate,
  onSection,
  onPost,
  accountEmail,
  accountName,
  onLogout,
  isAdmin = false,
}: {
  section: string;
  navigate: (p: Page, state?: Partial<RouteState>) => void;
  onSection: (section: string) => void;
  onPost: () => void;
  accountEmail: string;
  accountName: string;
  onLogout: () => void;
  isAdmin?: boolean;
}) {
  const [notice, setNotice] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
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
              <small>Account</small>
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

                    {item.label === "Notifications" && (
                      <b className="portal-nav-count">3</b>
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

        {notice && (
          <div className="toast-inline">
            <Icon name="check" />
            {notice}
          </div>
        )}

        {section === "Overview" ? (
          <Overview setSection={onSection} />
        ) : section === "Notifications" ? (
          <Notifications />
        ) : section === "My Listings" ? (
          <LiveOwnListings />
        ) : section === "Account Settings" ? (
          <AccountSettings accountName={accountName} accountEmail={accountEmail} />
        ) : (
          <RequestSection
            key={section}
            name={section}
            onAction={(message) => setNotice(message)}
          />
        )}
      </section>
    </main>
  );
}

function Overview({ setSection }: { setSection: (v: string) => void }) {
  const stats = [
    ["Active listings", "3", "+1 this month"],
    ["Pending requests", "2", "Needs attention"],
    ["Upcoming returns", "1", "Due on Friday"],
    ["Unread notifications", "3", "View updates"],
  ];

  const activity = [
    ["New rental request", "Canon EOS camera · 10–12 Oct", "12 min ago"],
    ["Listing approved", "Aluminium laptop stand", "Yesterday"],
    ["Return reminder", "Tripod is due this Friday", "2 days ago"],
  ];

  return (
    <>
      <div className="stat-grid">
        {stats.map(([title, value, note]) => (
          <button
            type="button"
            key={title}
            onClick={() => {
              if (title === "Active listings") setSection("My Listings");
              else if (title === "Pending requests") setSection("Requests Received");
              else if (title === "Upcoming returns") setSection("Rental Bookings");
              else if (title === "Unread notifications") setSection("Notifications");
            }}
          >
            <span>{title}</span>
            <strong>{value}</strong>
            <small>{note}</small>
          </button>
        ))}
      </div>

      <div className="dashboard-columns">
        <section className="panel">
          <div className="panel-title">
            <h2>Recent activity</h2>
            <button
              type="button"
              onClick={() => setSection("Notifications")}
            >
              View all
            </button>
          </div>

          {activity.map(([title, description, time]) => (
            <div className="activity" key={title}>
              <span><Icon name="bell" /></span>
              <div>
                <strong>{title}</strong>
                <p>{description}</p>
              </div>
              <small>{time}</small>
            </div>
          ))}
        </section>

        <section className="panel">
          <div className="panel-title">
            <h2>Upcoming</h2>
          </div>
          <div className="upcoming">
            <Badge tone="warning">Return due</Badge>
            <span>Friday, 16 October</span>
            <h3>Manfrotto travel tripod</h3>
            <p>Return to Amaya near CINEC Campus</p>
            <Button
              variant="secondary"
              onClick={() => setSection("Rental Bookings")}
            >
              View booking
            </Button>
          </div>
        </section>
      </div>
    </>
  );
}

function Notifications() {
  return <section className="panel notification-list"><div className="panel-title"><h2>Recent updates</h2><button onClick={() => demoFeedback("All notifications marked as read.")}>Mark all as read</button></div>{[
    ["Listing approved", "Your laptop stand is now visible in the marketplace.", "2 min ago", "success"],
    ["Rental request accepted", "Kasun accepted your camera request. Contact details are now available.", "1 hour ago", "info"],
    ["Return due tomorrow", "Remember to return the travel tripod by 6:00 PM.", "Yesterday", "warning"],
    ["Report update", "Admin reviewed your report and marked it resolved.", "3 days ago", "neutral"],
  ].map(([a, b, c, t]) => <div className="notification" key={a}><span className={`notice-dot ${t}`} /><div><strong>{a}</strong><p>{b}</p><small>{c} · Email notification also sent</small></div></div>)}</section>;
}

function AccountSettings({
  accountName,
  accountEmail,
}: {
  accountName: string;
  accountEmail: string;
}) {
  const [name, setName] = useState(accountName);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    setName(accountName);
  }, [accountName]);

  const saveName = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const nextName = name.trim();
    if (!nextName || saving) return;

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

      setMessage("Name saved.");
    } catch {
      setMessage("Could not save your name. Please try again.");
    } finally {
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

function RequestSection({
  name,
  onAction,
}: {
  name: string;
  onAction: (message: string) => void;
}) {
  const [filter, setFilter] = useState("All statuses");
  const [detailsOpen, setDetailsOpen] = useState(false);

  const emptySections: Record<
    string,
    { icon: string; title: string; message: string }
  > = {
    "Exchange Offers": {
      icon: "grid",
      title: "No exchange offers yet",
      message: "Offers you make or receive for an item will appear here.",
    },
    "Donation Requests": {
      icon: "heart",
      title: "No donation requests yet",
      message: "Requests for items you donate will appear here.",
    },
    Wishlist: {
      icon: "heart",
      title: "Your wishlist is empty",
      message: "Save items you like to find them here later.",
    },
    Reviews: {
      icon: "star",
      title: "No reviews yet",
      message: "Reviews will appear here after completed exchanges.",
    },
  };

  const sections: Record<
    string,
    {
      title: string;
      image: string;
      imageAlt: string;
      status: string;
      summary: string;
      note: string;
      details: string;
    }
  > = {
    "Requests Sent": {
      title: "Canon EOS 80D camera kit",
      image: photos.camera,
      imageAlt: "Canon camera",
      status: "Pending",
      summary: "Rental request · 10–12 October · Rs. 1,500",
      note: "Waiting for the owner to respond",
      details:
        "Your request has been sent. Contact details stay hidden until the owner accepts it.",
    },
    "Requests Received": {
      title: "Aluminium laptop stand",
      image: photos.laptop,
      imageAlt: "Laptop stand",
      status: "Pending",
      summary: "Purchase request · Kasun Perera · Rs. 3,200",
      note: "A student is waiting for your response",
      details:
        "Review this student's request before accepting or declining it.",
    },
    "Rental Bookings": {
      title: "50mm portrait lens",
      image: photos.lens,
      imageAlt: "Portrait lens",
      status: "Active",
      summary: "14–16 October · Return due 16 October · Rs. 1,500",
      note: "Rental in progress",
      details:
        "Agree on the handover and return arrangements with the owner.",
    },
    Purchases: {
      title: "Casio scientific calculator",
      image: photos.calculator,
      imageAlt: "Scientific calculator",
      status: "Completed",
      summary: "Purchased on 8 October · Rs. 4,500",
      note: "Purchase complete",
      details:
        "The purchase is complete. You can review the seller after handover.",
    },
  };

  const item = sections[name];
  const [status, setStatus] = useState(item?.status ?? "");

  if (emptySections[name]) {
    const content = emptySections[name];

    return (
      <div className="empty-state panel">
        <span>
          <Icon name={content.icon} size={30} />
        </span>
        <h2>{content.title}</h2>
        <p>{content.message}</p>
      </div>
    );
  }

  if (!item) return null;

  const changeStatus = (newStatus: string) => {
    setStatus(newStatus);
    onAction(`Demo: ${name.toLowerCase()} marked ${newStatus.toLowerCase()}.`);
  };

  const visible = filter === "All statuses" || filter === status;
  const badgeTone =
    status === "Pending"
      ? "warning"
      : ["Active", "Accepted", "Completed"].includes(status)
        ? "success"
        : "neutral";

  const steps = [
    "Pending",
    "Accepted",
    "Active",
    "Return Due",
    "Completed",
  ];

  return (
    <section className="panel">
      <div className="panel-title">
        <h2>{name}</h2>

        <select
          aria-label={`Filter ${name} by status`}
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        >
          {[
            "All statuses",
            "Pending",
            "Accepted",
            "Active",
            "Completed",
            "Cancelled",
            "Declined",
          ].map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
      </div>

      {visible ? (
        <>
          <div className="request-card">
            <img src={item.image} alt={item.imageAlt} />

            <div>
              <Badge tone={badgeTone}>{status}</Badge>
              <h3>{item.title}</h3>
              <p>{item.summary}</p>
              <small>{item.note}</small>
            </div>

            <div className="request-actions">
              {name === "Requests Received" && status === "Pending" ? (
                <>
                  <Button onClick={() => changeStatus("Accepted")}>
                    Accept
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => changeStatus("Declined")}
                  >
                    Decline
                  </Button>
                </>
              ) : (
                <Button
                  variant="secondary"
                  onClick={() => setDetailsOpen(!detailsOpen)}
                >
                  {detailsOpen
                    ? "Hide details"
                    : name === "Rental Bookings"
                      ? "View booking"
                      : name === "Purchases"
                        ? "View purchase"
                        : "View request"}
                </Button>
              )}

              {name === "Requests Sent" && status === "Pending" && (
                <Button
                  variant="ghost"
                  onClick={() => changeStatus("Cancelled")}
                >
                  Cancel request
                </Button>
              )}
            </div>
          </div>

          {detailsOpen && (
            <p className="request-extra">{item.details}</p>
          )}

          {(name === "Requests Sent" ||
            name === "Rental Bookings") &&
            status !== "Cancelled" && (
              <div className="status-strip">
                {steps.map((step, index) => (
                  <span
                    className={
                      index <= steps.indexOf(status) ? "active" : ""
                    }
                    key={step}
                  >
                    <i>{index + 1}</i>
                    {step}
                  </span>
                ))}
              </div>
            )}
        </>
      ) : (
        <div className="request-filter-empty">
          No {name.toLowerCase()} with the status “{filter}”.
        </div>
      )}
    </section>
  );
}

function Admin({ navigate, section, onSection }: { navigate: (p: Page, state?: Partial<RouteState>) => void; section: string; onSection: (section: string) => void }) {
  return <main className="portal admin"><aside className="portal-side"><Brand onClick={() => navigate("home")} /><Badge tone="neutral">Admin portal</Badge><nav><button onClick={() => onSection("Listing Approval")}>Listing approval</button></nav><Button variant="ghost" onClick={() => navigate("home")}>← Public marketplace</Button></aside><section className="portal-main"><h1>Listing approval</h1><LiveAdminListings /></section></main>;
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

function InfoPage({ title, goBack, navigate }: { title: string; goBack: () => void; navigate: (p: Page, state?: Partial<RouteState>) => void }) {
  const content: Record<string, [string, string[]]> = {
    "Safety on Vikka.lk": ["Meet safely, protect your information, and inspect every item before completing an exchange.", ["Meet in a busy campus location.", "Never hand over original identity documents.", "Contact details appear only after a request is accepted."]],
    "Privacy": ["Your student registration number, phone number, recovery email, and sensitive details are never shown publicly.", ["We use general areas, not permanent addresses.", "Vikka.lk does not request live GPS locations.", "Identity-document images are not accepted."]],
    "Terms": ["Use Vikka.lk respectfully and only for genuine campus transactions.", ["Listings require admin approval.", "Users arrange payment and collection directly.", "Prohibited or misleading listings may be removed."]],
    "Prohibited items": ["Some items cannot be listed in the campus marketplace.", ["Weapons, illegal drugs, and stolen goods", "Student IDs, bank cards, and fake documents", "Prescription medicine, alcohol, tobacco, and counterfeit products"]],
    "Help centre": ["Find help with listings, requests, returns, and account access.", ["Requests and contact privacy", "Listing approval and edits", "Returns, reports, and reviews"]],
    "Contact": ["Need help with this prototype?", ["Use the in-app report path for transaction issues.", "Account and listing notifications are sent in-app and by email.", "No SMS or push notifications are used."]],
    "Report this listing": ["Tell the moderation team what is wrong with this listing.", ["Misleading description", "Prohibited or unsafe item", "Duplicate, unavailable, or suspicious listing"]],
    "Kasun’s student profile": ["A privacy-safe summary of this marketplace member.", ["★ 4.9 from 12 reviews", "8 completed campus exchanges", "Member since September 2025"]],
  };
  const [intro, bullets] = content[title] ?? ["This Vikka.lk information page is connected and ready for production content.", ["Clear campus guidance", "Privacy-first behavior", "Support for the campus community"]];
  return <main className="info-page section"><button className="back-link" onClick={goBack}>← Back</button><Badge tone="verified">Vikka.lk guide</Badge><h1>{title}</h1><p className="info-lead">{intro}</p><section className="panel info-panel">{bullets.map((item) => <div key={item}><Icon name="check" /><span>{item}</span></div>)}</section>{title === "Report this listing" && <div className="form-card form-stack"><label>Reason<select><option>Select a reason</option>{bullets.map(x => <option key={x}>{x}</option>)}</select></label><label>Short description<textarea placeholder="Add helpful context for the admin team" /></label><Button onClick={() => demoFeedback("Report submitted. You can track it from your dashboard.")}>Submit report</Button></div>}<Button variant="secondary" onClick={() => navigate("home")}>Return home</Button></main>;
}

export function Footer({ navigate, openBrowse }: { navigate: (p: Page, state?: Partial<RouteState>) => void; openBrowse: (tab?: string) => void }) {
  return <footer><div className="section footer-grid"><div><Brand onClick={() => navigate("home")} /><p>Rent. Sell. Exchange. Share.<br />A trusted marketplace for campus life.</p></div><div><strong>Marketplace</strong>{["Browse", "Rent", "Buy", "Exchange", "Donate"].map(x => <button onClick={() => openBrowse(x === "Browse" ? "All" : x)} key={x}>{x}</button>)}</div><div><strong>Support</strong>{["How it works", "Safety", "Help centre", "Contact"].map(x => <button onClick={() => x === "How it works" ? (navigate("home"), window.setTimeout(() => document.querySelector("#how")?.scrollIntoView(), 0)) : navigate("info", { infoTitle: x === "Safety" ? "Safety on Vikka.lk" : x })} key={x}>{x}</button>)}</div><div><strong>Legal</strong>{["Terms", "Privacy", "Prohibited items"].map(x => <button onClick={() => navigate("info", { infoTitle: x })} key={x}>{x}</button>)}</div></div><div className="footer-bottom section"><span>© 2026 Vikka.lk · Interactive prototype</span></div></footer>;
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
  const [route, setRoute] = useState<RouteState>(initialRoute); const [browseState, setBrowseState] = useState<BrowseState>(initialRoute.browse ?? defaultBrowse); const [flow, setFlow] = useState<"rental" | "sale" | null>(null); const [loggedIn, setLoggedIn] = useState(false); const [signIn, setSignIn] = useState(false); const [feedback, setFeedback] = useState("");
  const [accountEmail, setAccountEmail] = useState("");
  const [accountName, setAccountName] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);
  const [authReady, setAuthReady] = useState(false);

  // Role is read from user_roles (RLS allows each user to read their own
  // row only). Admin capabilities are enforced server-side by the database;
  // this flag only decides what the UI shows. Any failure defaults to
  // non-admin — the frontend is never the source of truth for permissions.
  const refreshAdminFlag = async (userId?: string) => {
    if (!userId) {
      setIsAdmin(false);
      return;
    }

    try {
      const { data, error } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", userId)
        .maybeSingle();

      if (!error) setIsAdmin(data?.role === "admin");
      else setIsAdmin(false);
    } catch {
      setIsAdmin(false);
    }
  };

  useEffect(() => {
    let active = true;

    const applySession = (session: Session | null) => {
      setLoggedIn(Boolean(session));
      setAccountEmail(session?.user.email ?? "");
      setAccountName(String(session?.user.user_metadata?.full_name ?? ""));
      void refreshAdminFlag(session?.user.id);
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

  const page = route.page; const selected = listings.find(item => item.id === route.listingId) ?? listings[0];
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
    const onPop = (event: PopStateEvent) => { const next: RouteState = event.state?.vikka ? event.state : routeFromHash(window.location.hash); setRoute(next); setBrowseState(next.browse ?? defaultBrowse); setFlow(null); setSignIn(false); };
    const onFeedback = (event: Event) => { setFeedback((event as CustomEvent<string>).detail); window.setTimeout(() => setFeedback(""), 2600); };
    window.addEventListener("popstate", onPop); window.addEventListener("vikka:feedback", onFeedback);
    return () => { window.removeEventListener("popstate", onPop); window.removeEventListener("vikka:feedback", onFeedback); };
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

  const openBrowse = (tab = "All", category?: string) => { const next = { ...browseState, tab: tab === "Buy" ? "Buy" : tab, category: category ?? browseState.category, empty: false }; setBrowseState(next); navigate("browse", { browse: next }); };
  const openItem = (item: typeof listings[number]) => navigate("detail", { listingId: item.id });
  const protectedAction = () => loggedIn ? setFlow(selected.type === "Rent" ? "rental" : "sale") : setSignIn(true);
  let pageContent: ReactNode;
  if (page === "home") pageContent = <Home navigate={navigate} openBrowse={openBrowse} openItem={openItem} />;
  else if (page === "browse") pageContent = <LiveBrowse key={`${browseState.tab}:${browseState.category}:${browseState.query}`} openItem={(id) => navigate("detail", { listingId: id })} initialType={browseState.tab} initialCategory={browseState.category} initialSearch={browseState.query} />;
  else if (page === "detail") pageContent = <LiveDetail id={String(route.listingId ?? "")} back={() => goBack("browse")} />;
  else if (page === "auth") pageContent = <AuthFlow mode={route.authMode ?? "register"} setMode={(authMode) => setRoute(current => ({ ...current, authMode }))} goBack={() => goBack("home")} onHome={() => navigate("home")} done={() => { setLoggedIn(true); navigate("dashboard", { dashboardSection: "Overview" }) }} />;
  else if (page === "dashboard") pageContent = (
    <Dashboard
      section={route.dashboardSection ?? "Overview"}
      navigate={navigate}
      onSection={(dashboardSection) => navigate("dashboard", { dashboardSection })}
      onPost={() => navigate("post")}
      accountEmail={accountEmail}
      accountName={accountName}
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
    {pageContent}
    {!standalone && <Footer navigate={navigate} openBrowse={openBrowse} />}
    {feedback && <div className="global-toast" role="status"><Icon name="check" />{feedback}</div>}
    {signIn && <Modal onClose={() => setSignIn(false)}><div className="signin-dialog"><span><Icon name="shield" size={30} /></span><h2>Sign in to continue</h2><p>Log in to your Vikka account to continue.</p><Button className="full" onClick={() => { setSignIn(false); navigate("auth", { authMode: "register" }) }}>Create account</Button><Button variant="secondary" className="full" onClick={() => { setSignIn(false); navigate("auth", { authMode: "login" }) }}>Log in</Button><small>Guests can browse listings, prices and general locations, but cannot send requests, save items or post listings.</small></div></Modal>}
    {flow === "rental" && <RentalFlow item={selected} close={() => setFlow(null)} />}
    {flow === "sale" && <SaleFlow item={selected} close={() => setFlow(null)} />}
  </div>;
}
