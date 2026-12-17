"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

type WorkspaceIconName =
  | "home"
  | "clients"
  | "quotes"
  | "schedule"
  | "invoices"
  | "settings"
  | "billing"
  | "owner"
  | "more";

function WorkspaceIcon({ name }: { name: WorkspaceIconName }) {
  const common = {
    fill: "none",
    stroke: "currentColor",
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    strokeWidth: 1.8,
  };

  switch (name) {
    case "home":
      return <svg viewBox="0 0 24 24" {...common}><path d="m3 10 9-7 9 7" /><path d="M5.5 9v11h13V9M9 20v-6h6v6" /></svg>;
    case "clients":
      return <svg viewBox="0 0 24 24" {...common}><circle cx="9" cy="8" r="3" /><path d="M3.5 20v-1.5a5.5 5.5 0 0 1 11 0V20zM16 5.5a3 3 0 0 1 0 5.8M17 14a4.5 4.5 0 0 1 3.5 4.4V20h-3" /></svg>;
    case "quotes":
      return <svg viewBox="0 0 24 24" {...common}><path d="M6 3.5h8l4 4V20H6z" /><path d="M14 3.5v4h4M9 12h6M9 16h6" /></svg>;
    case "invoices":
      return <svg viewBox="0 0 24 24" {...common}><path d="M6 3.5h12v17l-3-1.5-3 1.5-3-1.5-3 1.5z" /><path d="M9 8h6M9 12h6M9 16h3" /></svg>;
    case "schedule":
      return <svg viewBox="0 0 24 24" {...common}><rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M7.5 3.5v3M16.5 3.5v3M3.5 9.5h17M8 13h3M8 16h3M14 13h2.5" /></svg>;
    case "settings":
      return <svg viewBox="0 0 24 24" {...common}><path d="M4 6h16M4 12h16M4 18h16" /><circle cx="9" cy="6" r="2" /><circle cx="15" cy="12" r="2" /><circle cx="10" cy="18" r="2" /></svg>;
    case "billing":
      return <svg viewBox="0 0 24 24" {...common}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 9h18M7 15h4" /></svg>;
    case "owner":
      return <svg viewBox="0 0 24 24" {...common}><path d="M12 3 19 6v5c0 4.5-2.8 7.7-7 10-4.2-2.3-7-5.5-7-10V6z" /><path d="m12 7 1.2 2.5 2.8.4-2 2 .5 2.8-2.5-1.3-2.5 1.3.5-2.8-2-2 2.8-.4z" /></svg>;
    case "more":
      return <svg viewBox="0 0 24 24" {...common}><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></svg>;
    default:
      return null;
  }
}

const links = [
  { href: "/dashboard", label: "Home", mobileLabel: "Home", icon: "home", mobilePrimary: true },
  { href: "/clients", label: "Clients", mobileLabel: "Clients", icon: "clients", mobilePrimary: true },
  { href: "/quotes", label: "Quotes", mobileLabel: "Quotes", icon: "quotes", mobilePrimary: true },
  { href: "/schedule", label: "Schedule", mobileLabel: "Schedule", icon: "schedule", mobilePrimary: true },
  { href: "/invoices", label: "Invoices", mobileLabel: "Invoices", icon: "invoices" },
  { href: "/settings", label: "Business profile", mobileLabel: "Profile", icon: "settings" },
  { href: "/billing", label: "Billing", mobileLabel: "Billing", icon: "billing" },
] satisfies {
  href: string;
  label: string;
  mobileLabel: string;
  icon: WorkspaceIconName;
  mobilePrimary?: boolean;
}[];

export function WorkspaceShell({
  businessName,
  isPlatformAdmin,
  children,
}: {
  businessName: string;
  isPlatformAdmin: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const isCurrent = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const moreLinks = links.filter((link) => !link.mobilePrimary);
  const moreIsActive = moreLinks.some((link) => isCurrent(link.href)) ||
    (isPlatformAdmin && pathname.startsWith("/admin"));

  async function signOut() {
    setSigningOut(true);
    const { error } = await createClient().auth.signOut();
    if (error) {
      setSigningOut(false);
      return;
    }
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="app-frame">
      <aside className="sidebar">
        <Link href="/dashboard" className="brand-lockup" onClick={() => setMoreOpen(false)}>
          <span className="brand-mark">P</span><span>ProQuote</span>
        </Link>
        <div className="mobile-business">
          <span className="avatar">{businessName.slice(0, 1).toUpperCase()}</span>
          <span className="mobile-business-name">{businessName}</span>
        </div>
        <div className="sidebar-business">
          <span className="avatar">{businessName.slice(0, 1).toUpperCase()}</span>
          <span><strong>{businessName}</strong><small>Business workspace</small></span>
        </div>
        <nav
          className="main-nav"
          aria-label="Main navigation"
          onKeyDown={(event) => {
            if (event.key === "Escape") setMoreOpen(false);
          }}
        >
          <p className="nav-caption">YOUR WORKSPACE</p>
          {links.map((link) => (
            <Link
              className={`nav-link${isCurrent(link.href) ? " active" : ""}${link.mobilePrimary ? " mobile-primary" : ""}`}
              href={link.href}
              key={link.href}
              aria-current={isCurrent(link.href) ? "page" : undefined}
              onClick={() => setMoreOpen(false)}
            >
              <span className="nav-symbol" aria-hidden="true"><WorkspaceIcon name={link.icon} /></span>
              <span className="nav-label">{link.label}</span>
              <span className="mobile-nav-label">{link.mobileLabel}</span>
            </Link>
          ))}
          {isPlatformAdmin && (
            <div className="owner-nav">
              <p className="nav-caption">OWNER ONLY</p>
              <Link
                className={`nav-link${pathname.startsWith("/admin") ? " active owner-link" : " owner-link"}`}
                href="/admin"
                aria-current={pathname.startsWith("/admin") ? "page" : undefined}
                onClick={() => setMoreOpen(false)}
              >
                <span className="nav-symbol owner-symbol" aria-hidden="true"><WorkspaceIcon name="owner" /></span>
                <span className="nav-label">Owner dashboard</span>
                <span className="mobile-nav-label">Owner</span>
              </Link>
            </div>
          )}
          <button
            className={`nav-link mobile-more-trigger${moreIsActive ? " active" : ""}`}
            type="button"
            aria-expanded={moreOpen}
            aria-controls={moreOpen ? "mobile-more-menu" : undefined}
            onClick={() => setMoreOpen((open) => !open)}
          >
            <span className="nav-symbol" aria-hidden="true"><WorkspaceIcon name="more" /></span>
            <span className="mobile-nav-label">More</span>
          </button>
          {moreOpen && (
            <div className="mobile-more-menu" id="mobile-more-menu" role="group" aria-label="More navigation">
              <p>More</p>
              {moreLinks.map((link) => (
                <Link
                  className={`nav-link${isCurrent(link.href) ? " active" : ""}`}
                  href={link.href}
                  key={link.href}
                  aria-current={isCurrent(link.href) ? "page" : undefined}
                  onClick={() => setMoreOpen(false)}
                >
                  <span className="nav-symbol" aria-hidden="true"><WorkspaceIcon name={link.icon} /></span>
                  <span className="nav-label">{link.label}</span>
                </Link>
              ))}
              {isPlatformAdmin && (
                <Link
                  className={`nav-link owner-link${pathname.startsWith("/admin") ? " active" : ""}`}
                  href="/admin"
                  aria-current={pathname.startsWith("/admin") ? "page" : undefined}
                  onClick={() => setMoreOpen(false)}
                >
                  <span className="nav-symbol owner-symbol" aria-hidden="true"><WorkspaceIcon name="owner" /></span>
                  <span className="nav-label">Owner dashboard</span>
                </Link>
              )}
            </div>
          )}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-tip">
            <span aria-hidden="true">✦</span>
            <p><strong>Quick tip</strong><br />Save a client once, then attach them to every quote.</p>
          </div>
          <p>Quote simply. Get back to work.</p>
          <button className="signout-button" onClick={signOut} disabled={signingOut}>
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </aside>
      <main className="workspace-main">{children}</main>
    </div>
  );
}
