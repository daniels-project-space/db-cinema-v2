"use client";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import styles from "./ManagementShell.module.css";
import { CheckoutResumeControl } from "@/components/CheckoutResumeControl";
import { useRecoverablePhoto } from "@/components/account/useRecoverablePhoto";
import { IconMenu } from "@/components/icons";
import { RENTER_PROFILE_DESTINATIONS, SITE_NAVIGATION } from "@/lib/siteNavigation";

export type ManagementNav = { key: string; label: string; icon?: string; badge?: number };
const icons: Record<string, string> = {
  dashboard: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  rentals: "M6 6h12a2 2 0 0 1 2 2v12H4V8a2 2 0 0 1 2-2Z M9 6V3h6v3 M8 12h8 M8 16h5",
  favorites: "M20.8 4.8a5.5 5.5 0 0 0-7.8 0L12 5.9l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.4a5.5 5.5 0 0 0 0-7.8Z",
  messages: "M4 4h16v13H9l-5 4V4Z M8 8h8 M8 12h5",
  calendar: "M4 5h16v16H4z M8 3v4 M16 3v4 M4 10h16 M8 14h2 M14 14h2",
  inventory: "M3 7h18v14H3z M3 7l3-4h12l3 4 M8 7v14 M16 7v14 M10 12h4",
  reports: "M4 3h16v18H4z M8 16v-4 M12 16V7 M16 16v-6",
  documents: "M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6",
  people: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z M3 21v-3a6 6 0 0 1 12 0v3 M17 5a3 3 0 0 1 0 6 M18 15a4 4 0 0 1 3 4v2",
  settings: "M12 3v3 M12 18v3 M3 12h3 M18 12h3 M5.6 5.6l2.1 2.1 M16.3 16.3l2.1 2.1 M5.6 18.4l2.1-2.1 M16.3 7.7l2.1-2.1 M16 12a4 4 0 1 0-8 0 4 4 0 0 0 8 0Z",
};
const mobileNavigationQuery = "(max-width: 640px)";
function HeaderAvatar({ url, name }: { url?: string | null; name: string }) {
  const photo = useRecoverablePhoto(url);
  return <>
    {!photo.loaded && <span aria-hidden="true">{name.trim().slice(0, 1).toUpperCase() || "A"}</span>}
    {url && !photo.failed && <img ref={photo.imageRef} data-testid="account-header-avatar" src={url} alt="" referrerPolicy="no-referrer"
      onLoad={photo.onLoad} onError={photo.onError} style={{ opacity: photo.loaded ? 1 : 0 }} />}
  </>;
}
const ProfileMenuContext = createContext<{
  open: boolean;
  toggle: (trigger: HTMLButtonElement) => void;
} | null>(null);

export function ManagementProfileMenuTrigger({ children, verified }: { children: ReactNode; verified: boolean }) {
  const menu = useContext(ProfileMenuContext);
  return <button
    type="button"
    className="relative inline-flex shrink-0 cursor-pointer rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-400"
    data-testid="account-profile-avatar"
    aria-label={verified ? "Account menu, identity verified" : "Account menu"}
    aria-expanded={menu?.open ?? false}
    aria-controls={menu?.open ? "renter-profile-menu" : undefined}
    onClick={(event) => menu?.toggle(event.currentTarget)}
  >
    {children}
  </button>;
}

export function ManagementShell({ role, title, name, email, avatarUrl, subtitle, nav, active, onNavigate, actions, menuActions, profileMenuActions, children, screenOverride, breadcrumb }: { screenOverride?: string; breadcrumb?: ReactNode; role: "renter" | "admin"; title: string; name: string; email?: string; avatarUrl?: string | null; subtitle?: string; nav: ManagementNav[]; active: string; onNavigate: (key: string) => void; actions?: ReactNode; menuActions?: ReactNode; profileMenuActions?: ReactNode; children: ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [siteMenuOpen, setSiteMenuOpen] = useState(false);
  const [profileMenuOpener, setProfileMenuOpener] = useState<HTMLButtonElement | null>(null);
  const profileMenuOpen = profileMenuOpener !== null;
  const managementRef = useRef<HTMLDivElement>(null);
  const siteNavigationRef = useRef<HTMLDivElement>(null);
  const siteMenuRootRef = useRef<HTMLDivElement>(null);
  const profileMenuRootRef = useRef<HTMLDivElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const profileMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const profilePopoverRef = useRef<HTMLDivElement>(null);
  const menuWasOpenRef = useRef(false);
  const mobileDrawerOpen = menuOpen;
  const screen = screenOverride ?? (active === "inbox" || active === "chat" ? "messages" : active === "bookings" ? "rentals" : active);
  const secondaryNav = screen === "documents" ? nav.filter(item => ["enquiries","calls","fund","stories"].includes(item.key)) : [];
  const primaryNavBase = screen === "documents" ? nav.filter(item => !secondaryNav.includes(item)) : nav;
  const primaryNav = primaryNavBase;
  const unreadMessages = nav.find(item => item.key === "chat")?.badge ?? 0;
  useEffect(() => {
    const header = siteNavigationRef.current;
    if (!header) return;
    const measure = () => managementRef.current?.style.setProperty("--management-site-header-height", `${header.getBoundingClientRect().height}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!menuOpen && !siteMenuOpen && !profileMenuOpener) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        setMenuOpen(false);
        setSiteMenuOpen(false);
        setProfileMenuOpener(null);
        if (!menuOpen) window.requestAnimationFrame(() => (profileMenuOpener ?? menuTriggerRef.current)?.focus());
        return;
      }
      if (event.key !== "Tab" || !menuOpen) return;
      const focusable = Array.from(sidebarRef.current?.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),[tabindex]:not([tabindex="-1"])') ?? []).filter(element => element.getClientRects().length > 0);
      if (!focusable.length) { event.preventDefault(); return; }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || !sidebarRef.current?.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !sidebarRef.current?.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [menuOpen, siteMenuOpen, profileMenuOpener]);
  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const frame = window.requestAnimationFrame(() => sidebarRef.current?.querySelector<HTMLButtonElement>('[aria-label="Close account menu"]')?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [mobileDrawerOpen]);
  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [mobileDrawerOpen]);
  useEffect(() => {
    if (menuWasOpenRef.current && !menuOpen && !siteMenuOpen && !profileMenuOpen) {
      const frame = window.requestAnimationFrame(() => {
        const trigger = menuTriggerRef.current;
        if (trigger?.isConnected && !trigger.disabled && trigger.getClientRects().length > 0) trigger.focus();
      });
      menuWasOpenRef.current = menuOpen;
      return () => window.cancelAnimationFrame(frame);
    }
    menuWasOpenRef.current = menuOpen;
  }, [menuOpen, siteMenuOpen, profileMenuOpen]);
  useEffect(() => {
    const viewport = window.matchMedia(mobileNavigationQuery);
    const closeResponsiveMenu = (event: MediaQueryListEvent) => {
      if (!event.matches) {
        setMenuOpen(false);
      } else if (siteMenuOpen) {
        const focused = document.activeElement;
        // The CSS breakpoint can drop focus from a hidden popover link before this event.
        const restoreFocus = focused === document.body || siteMenuRootRef.current?.contains(focused);
        setSiteMenuOpen(false);
        if (restoreFocus) window.requestAnimationFrame(() => menuTriggerRef.current?.focus());
      }
    };
    viewport.addEventListener("change", closeResponsiveMenu);
    return () => viewport.removeEventListener("change", closeResponsiveMenu);
  }, [siteMenuOpen]);
  useEffect(() => {
    if (!siteMenuOpen && !profileMenuOpener) return;
    const closeOutside = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && siteMenuOpen && !siteMenuRootRef.current?.contains(target)) setSiteMenuOpen(false);
      if (target instanceof Node && profileMenuOpener && !profileMenuRootRef.current?.contains(target) && !profileMenuOpener.contains(target)) setProfileMenuOpener(null);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [siteMenuOpen, profileMenuOpener]);
  useEffect(() => {
    if (!profileMenuOpener || profileMenuOpener === profileMenuTriggerRef.current) return;
    profilePopoverRef.current?.querySelector<HTMLElement>('button:not([disabled]), a[href]')?.focus();
  }, [profileMenuOpener]);
  const toggleProfileMenu = (trigger: HTMLButtonElement) => {
    setMenuOpen(false);
    setSiteMenuOpen(false);
    setProfileMenuOpener(opener => opener === trigger ? null : trigger);
  };
  const toggleNavigation = () => {
    setProfileMenuOpener(null);
    if (role === "renter" && !window.matchMedia(mobileNavigationQuery).matches) {
      setMenuOpen(false);
      setSiteMenuOpen(value => !value);
    } else {
      setSiteMenuOpen(false);
      setMenuOpen(value => !value);
    }
  };
  return <div ref={managementRef} className={styles.management}>
    <div ref={siteNavigationRef} className={styles.siteNavigation} inert={mobileDrawerOpen} aria-hidden={mobileDrawerOpen || undefined}>
      <header className={styles.managementHeader}>
        <div className={styles.navigationMenuRoot} ref={siteMenuRootRef} onBlur={(event) => {
          if (siteMenuOpen && event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setSiteMenuOpen(false);
        }}>
      <button ref={menuTriggerRef} type="button" aria-label={role === "renter" ? "Open account and site navigation" : "Toggle account menu"} data-testid="management-navigation-toggle" aria-expanded={menuOpen || siteMenuOpen} aria-controls={menuOpen ? "management-navigation-dialog" : siteMenuOpen ? "renter-site-links-menu" : undefined} onClick={toggleNavigation} className={styles.menuButton} data-site-nav-trigger={role === "renter" ? "true" : undefined}>
            {role === "renter" ? <IconMenu aria-hidden="true" className="h-5 w-5" /> : "☰"}
          </button>
          {role === "renter" && siteMenuOpen && <div id="renter-site-links-menu" className={styles.siteLinksPopover}>
            <nav aria-label="Account pages" className={styles.siteMenuSection}>
              <p className={styles.siteMenuHeading}>Your account</p>
              <div className={styles.siteAccountGrid}>
                {primaryNav.map(item => <button key={item.key} type="button" data-testid={`renter-site-menu-account-${item.key}`} aria-current={active === item.key ? "page" : undefined} onClick={() => { onNavigate(item.key); setSiteMenuOpen(false); }}>
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d={icons[item.icon ?? item.key] ?? icons.rentals} /></svg>
                  <span>{item.label}</span>
                  {!!item.badge && <b>{item.badge > 99 ? "99+" : item.badge}</b>}
                </button>)}
              </div>
            </nav>
            <nav aria-label="Site pages" className={`${styles.siteMenuSection} ${styles.sitePublicLinks}`}>
              <p className={styles.siteMenuHeading}>Explore DB Cinema</p>
              {SITE_NAVIGATION.map(item => <Link key={item.href} href={item.href} onClick={() => setSiteMenuOpen(false)}>{item.label}<span aria-hidden="true">↗</span></Link>)}
            </nav>
          </div>}
        </div>
        <Link href="/" className={styles.headerLogo} aria-label="DB Cinema Rentals home"><span>DB</span> <span>CINEMA</span><small>RENTALS</small></Link>
        <nav aria-label="Breadcrumb" className={styles.breadcrumb}>
          <i aria-hidden="true">/</i>
          {breadcrumb ?? <><button type="button" onClick={() => { onNavigate(role === "admin" ? "overview" : "rentals"); setMenuOpen(false); }}>{role === "admin" ? "Management" : "My account"}</button><i aria-hidden="true">/</i><strong aria-current="page">{title}</strong></>}
        </nav>
        <div className={styles.actor}>
          {role === "renter" ? <div ref={profileMenuRootRef} className={styles.profileMenuRoot} onBlur={(event) => {
            if (profileMenuOpen && event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget) && !profileMenuOpener?.contains(event.relatedTarget)) setProfileMenuOpener(null);
          }}>
            <button ref={profileMenuTriggerRef} type="button" className={styles.profileMenuTrigger} data-testid="account-profile-menu-trigger" aria-label={`Account menu for ${name}`} aria-expanded={profileMenuOpen} aria-controls={profileMenuOpen ? "renter-profile-menu" : undefined} onClick={(event) => toggleProfileMenu(event.currentTarget)}>
              <span className={`${styles.avatar} ${styles.profileAvatar}`} data-testid="account-header-avatar-wrap"><HeaderAvatar key={avatarUrl ?? ""} url={avatarUrl} name={name} /></span>
              <span className={styles.profileTriggerText}>{name}<small>Renter</small></span>
              <svg aria-hidden="true" viewBox="0 0 16 16" className={styles.profileChevron}><path d="m4 6 4 4 4-4" /></svg>
            </button>
            {profileMenuOpen && <div id="renter-profile-menu" ref={profilePopoverRef} className={styles.profilePopover}>
              <div className={styles.profilePopoverIdentity}><strong>{name}</strong>{email && <span>{email}</span>}</div>
              {RENTER_PROFILE_DESTINATIONS.map(destination => {
                if (destination.key === "messages") {
                  return <button key={destination.key} type="button" data-testid="account-profile-menu-messages" data-href={destination.href} aria-current={active === "chat" ? "page" : undefined} disabled={active === "chat"} onClick={() => { onNavigate("chat"); setProfileMenuOpener(null); }}>
                    {destination.label}
                    {unreadMessages > 0 && <span className={styles.profileUnreadBadge}>{unreadMessages}</span>}
                  </button>;
                }
                if (destination.key === "account") {
                  return <button key={destination.key} type="button" data-testid="account-profile-menu" aria-current={active === "profile" ? "page" : undefined} onClick={() => { onNavigate("profile"); setProfileMenuOpener(null); }}>Profile settings</button>;
                }
                return <Link key={destination.key} data-testid={`account-profile-menu-${destination.key}`} href={destination.href} onClick={() => setProfileMenuOpener(null)}>{destination.label}</Link>;
              })}
              {profileMenuActions && <div className={styles.profileActions}>{profileMenuActions}</div>}
            </div>}
          </div> : <><span className={styles.avatar}>{name.slice(0, 1).toUpperCase()}</span><span>{name}<small>Administrator</small></span></>}
          {role === "renter" && <CheckoutResumeControl placement="account-header" />}
          {actions}
        </div>
      </header>
    </div>
    <div className={styles.shell} data-management-role={role} data-management-screen={screen}>
    {mobileDrawerOpen && <div className={styles.mobileMenuBackdrop} aria-hidden="true" data-testid="management-menu-backdrop" onClick={() => setMenuOpen(false)} />}
    <aside ref={sidebarRef} id="management-navigation-dialog" role={mobileDrawerOpen ? "dialog" : undefined} aria-modal={mobileDrawerOpen || undefined} aria-labelledby={mobileDrawerOpen ? "management-navigation-title" : undefined} className={`${styles.sidebar} ${menuOpen ? styles.open : ""}`}>
      {mobileDrawerOpen && <h2 id="management-navigation-title" className={styles.visuallyHidden}>{role === "admin" ? "Management navigation" : "Account and site navigation"}</h2>}
      <button type="button" aria-label="Close account menu" className={styles.closeButton} onClick={() => setMenuOpen(false)}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
      <nav id={role === "admin" ? "management-navigation" : "renter-account-navigation"} aria-label={role === "admin" ? "Management navigation" : "Account navigation"} className={styles.nav}>
        {primaryNav.map(item => <button type="button" key={item.key} aria-current={active === item.key ? "page" : undefined} onClick={() => { onNavigate(item.key); setMenuOpen(false); }} className={active === item.key ? styles.selected : ""}>
          <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d={icons[item.key === "marketing" || item.key === "inventory" ? "inventory" : item.key === "reports" ? "reports" : item.icon ?? "rentals"] ?? icons.rentals} /></svg>
          <span>{role === "admin" && /^(inventory|customers)\s*&/i.test(item.label) ? item.label.split(" &")[0] : item.label}</span>{!!item.badge && <b>{item.badge}</b>}
        </button>)}
      </nav>
      {role === "renter" && <nav aria-label="Public site pages" className={styles.mobileSiteNavigation}>
        <p>Explore DB Cinema</p>
        {SITE_NAVIGATION.map(item => <Link key={item.href} href={item.href} onClick={() => setMenuOpen(false)}>{item.label}<span aria-hidden="true">↗</span></Link>)}
      </nav>}
      {menuActions && <div className={styles.mobileMenuActions}>{menuActions}</div>}
      {secondaryNav.length>0 && <details className={styles.moreTools}><summary>More tools</summary>{secondaryNav.map(item=><button type="button" key={item.key} onClick={()=>{onNavigate(item.key);setMenuOpen(false);}}>{item.label}</button>)}</details>}
      <div className={styles.sidebarBottom}>
        <div className={styles.sidebarImage} aria-hidden="true"><img src={screen === "documents" ? "/images/management/documents-kit-spotlight.webp" : "/arri-deconstruct-poster.jpg"} alt="" loading="lazy" decoding="async" /></div>
        <p>PROFESSIONAL<br />KIT FOR<br />EXTRAORDINARY<br />STORIES.</p>
        <Link href="/gear" aria-label="Browse equipment">—</Link>
        <p className={styles.locations}>London</p>
        <span>DB Cinema Rentals<br />Gear people trust.</span>
      </div>
    </aside>
    <div className={styles.workspace} inert={mobileDrawerOpen} aria-hidden={mobileDrawerOpen || undefined}>
      <main className={styles.content}>
        <div className={styles.heading}><div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div></div>
        <ProfileMenuContext.Provider value={{ open: profileMenuOpen, toggle: toggleProfileMenu }}>
          {children}
        </ProfileMenuContext.Provider>
      </main>
    </div>
    </div>
  </div>;
}
