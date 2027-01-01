'use client';

/**
 * Admin sidebar navigation.
 *
 * Fixed column on desktop; slide-in drawer on mobile.
 * The drawer state is owned by `AdminShell`; this component only
 * renders the drawer and reacts to the `open` prop. Navigation
 * links are client-side `Link`s so the menu closes immediately
 * and the page transition stays smooth.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AdminIcon, type AdminIconName } from './AdminIcon';
import AdminLogoutButton from './AdminLogoutButton';
import type { AdminSession } from '@/lib/admin-auth';

type NavItem = {
  name: string;
  href: string;
  icon: AdminIconName;
};

const NAV_SECTIONS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Main',
    items: [
      { name: 'Dashboard', href: '/admin', icon: 'dashboard' },
      { name: 'Products', href: '/admin/products', icon: 'products' },
      { name: 'Inventory', href: '/admin/inventory', icon: 'inventory' },
      { name: 'Orders', href: '/admin/orders', icon: 'orders' },
    ],
  },
  {
    label: 'Manage',
    items: [
      { name: 'Customers', href: '/admin/customers', icon: 'customers' },
      { name: 'Coupons', href: '/admin/coupons', icon: 'coupons' },
      { name: 'Reviews', href: '/admin/reviews', icon: 'reviews' },
    ],
  },
  {
    label: 'System',
    items: [{ name: 'Settings', href: '/admin/settings', icon: 'settings' }],
  },
];

function isActive(pathname: string, href: string): boolean {
  if (href === '/admin') return pathname === '/admin' || pathname === '/admin/';
  return pathname.startsWith(href);
}

function initials(email: string | null): string {
  if (!email) return 'A';
  const local = email.split('@')[0] ?? email;
  const parts = local.split(/[._-]+/).filter(Boolean);
  return (parts[0]?.[0] ?? 'A').toUpperCase();
}

function isVisible(element: HTMLElement | null | undefined): boolean {
  if (!element) return false;

  const style = window.getComputedStyle(element);
  if (
    style.display === 'none' ||
    style.visibility === 'hidden' ||
    style.visibility === 'collapse'
  ) {
    return false;
  }

  return element.getClientRects().length > 0;
}

export default function AdminSidebar({
  session,
  open,
  onClose,
  triggerRef,
}: {
  session: AdminSession;
  open: boolean;
  onClose: () => void;
  triggerRef?: RefObject<HTMLButtonElement | null>;
}) {
  const pathname = usePathname();
const [signingOut, setSigningOut] = useState(false);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const desktopNavRef = useRef<HTMLElement>(null);
  const wasOpenRef = useRef(false);

  // Close the mobile drawer whenever the route changes.
  // `onClose` is stable in AdminShell, so this only fires on
  // route changes (and as a no-op on mount) instead of on every
  // parent render — which previously reopened/closed the drawer.
  useEffect(() => {
    onClose();
  }, [pathname, onClose]);

  // Lock body scroll while the mobile drawer is open.
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
}, [open]);

  // Move focus into the drawer on open. On close, prefer the
  // mobile trigger when it is visible; after switching to desktop
  // it is hidden, so move focus to the active (or first) link in
  // the persistent desktop sidebar instead.
  useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      closeButtonRef.current?.focus();
      return;
    }

    if (!wasOpenRef.current) return;
    wasOpenRef.current = false;

    const trigger = triggerRef?.current;
    if (trigger && isVisible(trigger)) {
      trigger.focus();
      return;
    }

    const desktopNav = desktopNavRef.current;
    if (!desktopNav || !isVisible(desktopNav)) return;

    const target =
      desktopNav.querySelector<HTMLAnchorElement>('a[aria-current="page"]') ??
      desktopNav.querySelector<HTMLAnchorElement>('a[href]');

    target?.focus();
  }, [open, triggerRef, desktopNavRef]);

  // Escape closes the drawer and Tab is trapped inside it while open.
  useEffect(() => {
    if (!open) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key !== 'Tab') return;

      const drawer = drawerRef.current;
      if (!drawer) return;

      const focusable = Array.from(
        drawer.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter(
        (element) =>
          element.offsetParent !== null || element === document.activeElement,
      );

      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  // A drawer left open across a breakpoint switch would overlay the
  // desktop layout; close it once the viewport becomes desktop.
  useEffect(() => {
    const mediaQuery = window.matchMedia('(min-width: 1024px)');
    const handleChange = (event: MediaQueryListEvent) => {
      if (event.matches) onClose();
    };

    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, [onClose]);

  const email = session.user.email ?? session.profile.email;

  const nav = (
    <>
      {/* Brand */}
      <div className="px-6 pt-7 pb-6">
        <p className="font-sans text-[0.625rem] uppercase tracking-[0.45em] text-brand-antiqueGold">
          House of Avenya
        </p>
        <p className="mt-2 font-display text-xl font-light uppercase tracking-[0.08em] text-brand-ivory">
          Admin
        </p>
        <div className="mt-4 h-px w-12 bg-brand-antiqueGold/60" />
      </div>

      {/* Navigation */}
      <nav aria-label="Admin navigation" className="flex-1 overflow-y-auto px-3 pb-6">
        {NAV_SECTIONS.map((section) => (
          <div key={section.label} className="mt-6 first:mt-0">
            <p className="px-3 pb-2 text-[0.625rem] font-medium uppercase tracking-[0.3em] text-brand-ivory/35">
              {section.label}
            </p>
            <ul className="space-y-1">
              {section.items.map((item) => {
                const active = isActive(pathname, item.href);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={onClose}
                      aria-current={active ? 'page' : undefined}
                      className={[
                        'group relative flex items-center gap-3 rounded-md px-3 py-2.5 text-sm transition-colors duration-300',
                        active
                          ? 'bg-white/[0.07] text-brand-antiqueGoldLight'
                          : 'text-brand-ivory/60 hover:bg-white/[0.04] hover:text-brand-ivory',
                      ].join(' ')}
                    >
                      {active && (
                        <span
                          aria-hidden="true"
                          className="absolute left-0 top-1/2 h-5 w-[2px] -translate-y-1/2 rounded-full bg-brand-antiqueGold"
                        />
                      )}
                      <AdminIcon
                        name={item.icon}
                        size={17}
                        className={active ? 'text-brand-antiqueGold' : 'text-brand-ivory/40 group-hover:text-brand-ivory/60'}
                      />
                      <span>{item.name}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Signed-in admin */}
      <div className="border-t border-white/10 px-5 py-5">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-brand-antiqueGold/40 bg-brand-antiqueGold/10 font-display text-sm text-brand-antiqueGoldLight"
          >
            {initials(email)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm text-brand-ivory/90">{email}</p>
            <p className="flex items-center gap-1.5 text-[0.625rem] uppercase tracking-[0.25em] text-brand-antiqueGold">
              <AdminIcon name="shield" size={11} />
              Admin
            </p>
          </div>
        </div>
        <div className="mt-4">
          <AdminLogoutButton
            disabled={signingOut}
            onSigningOutChange={setSigningOut}
          />
        </div>
        <Link
          href="/"
          className="mt-4 flex items-center gap-2 text-xs text-brand-ivory/40 transition-colors hover:text-brand-ivory/70"
        >
          <AdminIcon name="arrowLeft" size={13} />
          Back to storefront
        </Link>
      </div>
    </>
  );

  return (
    <>
{/* Desktop sidebar */}
      <aside
        id="admin-desktop-nav"
        ref={desktopNavRef}
        tabIndex={-1}
        aria-label="Admin navigation"
        className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col bg-brand-espresso lg:flex"
      >
        {nav}
      </aside>

      {/* Mobile drawer */}
      <div
        className={[
          'fixed inset-0 z-50 lg:hidden',
          open ? '' : 'pointer-events-none',
        ].join(' ')}
        aria-hidden={!open}
        inert={!open}
      >
        <div
          className={[
            'absolute inset-0 bg-brand-espresso/60 backdrop-blur-[2px] transition-opacity duration-300',
            open ? 'opacity-100' : 'opacity-0',
          ].join(' ')}
          onClick={onClose}
          aria-hidden="true"
        />
        <aside
          id="admin-mobile-nav"
          ref={drawerRef}
          role={open ? 'dialog' : undefined}
          aria-modal={open ? true : undefined}
          aria-hidden={!open}
          aria-label="Admin navigation"
          className={[
            'absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-brand-espresso shadow-2xl transition-transform duration-300 ease-out',
            open ? 'translate-x-0' : '-translate-x-full',
          ].join(' ')}
        >
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close navigation"
            className="absolute right-3 top-4 rounded-md p-2 text-brand-ivory/50 transition-colors hover:text-brand-ivory"
          >
            <AdminIcon name="close" />
          </button>
          {nav}
        </aside>
      </div>
    </>
  );
}
