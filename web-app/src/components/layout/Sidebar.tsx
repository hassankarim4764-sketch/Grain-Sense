'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { getAuth, signOut } from 'firebase/auth';
import firebaseApp from '@/config/firebase';
import { cn } from '@/lib/utils';
import { useSidebar } from '@/contexts/SidebarContext';
import { useAuth } from '@/contexts/AuthContext';
import { useLiveData } from '@/contexts/LiveDataContext';


const navItems = [
  {
    label: 'Dashboard',
    href: '/dashboard',
    icon: (active: boolean) => (
      <svg className="w-[17px] h-[17px]" viewBox="0 0 24 24" fill={active ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="7" height="7" rx="1.5" opacity={active ? 0.9 : 1} />
        <rect x="14" y="3" width="7" height="7" rx="1.5" opacity={active ? 0.6 : 1} />
        <rect x="3" y="14" width="7" height="7" rx="1.5" opacity={active ? 0.6 : 1} />
        <rect x="14" y="14" width="7" height="7" rx="1.5" opacity={active ? 0.9 : 1} />
      </svg>
    ),
  },
  {
    label: 'Realtime Monitor',
    href: '/monitor',
    icon: () => (
      <svg className="w-[17px] h-[17px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
      </svg>
    ),
  },
  {
    label: 'Storage Units',
    href: '/storage',
    icon: () => (
      <svg className="w-[17px] h-[17px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        <polyline points="9 22 9 12 15 12 15 22" />
      </svg>
    ),
  },
  {
    label: 'Alerts',
    href: '/alerts',
    icon: () => (
      <svg className="w-[17px] h-[17px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
        <path d="M13.73 21a2 2 0 0 1-3.46 0" />
      </svg>
    ),
  },
  {
    label: 'Analytics',
    href: '/analytics',
    icon: () => (
      <svg className="w-[17px] h-[17px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <line x1="18" y1="20" x2="18" y2="10" />
        <line x1="12" y1="20" x2="12" y2="4" />
        <line x1="6" y1="20" x2="6" y2="14" />
      </svg>
    ),
  },
  {
    label: 'Predictions',
    href: '/predictions',
    icon: () => (
      <svg className="w-[17px] h-[17px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
        <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
        <line x1="12" y1="22.08" x2="12" y2="12" />
      </svg>
    ),
  },
  {
    label: 'Settings',
    href: '/settings',
    icon: () => (
      <svg className="w-[17px] h-[17px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </svg>
    ),
  },
];

const mobileDrawerHrefs = new Set(['/storage', '/settings']);

// ─── User footer ──────────────────────────────────────────────────────────────

function UserFooter() {
  const { user, isAdmin } = useAuth();
  const router = useRouter();

  const displayName = user?.displayName ?? user?.email?.split('@')[0] ?? 'User';
  const initials    = displayName.split(' ').map((w: string) => w[0]).join('').toUpperCase().slice(0, 2);

  async function handleSignOut() {
    await signOut(getAuth(firebaseApp));
    router.replace('/login');
  }

  return (
    <div className="px-3 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] border-t border-white/[0.06]">
      <div className="flex items-center gap-2.5 px-2 py-2 rounded-xl bg-white/[0.04]">
        <div className="w-7 h-7 rounded-lg bg-[#1f5135] flex items-center justify-center flex-shrink-0 text-[10px] font-bold text-green-200">
          {initials}
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-[12px] font-semibold text-white/90 truncate leading-none">{displayName}</p>
          <p className="text-[9px] text-white/35 truncate mt-0.5">{isAdmin ? 'Admin' : 'Operator'}</p>
        </div>
        <button
          onClick={handleSignOut}
          title="Sign out"
          className="w-6 h-6 flex items-center justify-center rounded-lg hover:bg-white/[0.10] text-white/30 hover:text-white/70 transition-colors"
        >
          <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>
          </svg>
        </button>
      </div>
    </div>
  );
}

// ─── Sidebar ──────────────────────────────────────────────────────────────────

export function Sidebar() {
  const pathname = usePathname();
  const { isOpen, close } = useSidebar();
  const { isAdmin } = useAuth();
  const { liveAlerts } = useLiveData();
  const activeAlertCount = liveAlerts.filter(a => !a.resolved).length;

  return (
    <>
      {/* ── Mobile backdrop ── */}
      <div
        className={cn(
          'fixed inset-0 bg-black/50 z-[55] lg:hidden transition-opacity duration-300',
          isOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none',
        )}
        onClick={close}
        aria-hidden="true"
      />

      {/* ── Sidebar panel ── */}
      <aside
        className={cn(
          'fixed top-0 left-0 h-[100dvh] max-h-[100dvh] w-60 bg-[#0b1d0e] flex flex-col z-[60] select-none',
          'will-change-transform transition-transform duration-300 ease-in-out',
          isOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0',
        )}
      >
        {/* ── Logo ── */}
        <div className="h-16 flex items-center px-5 border-b border-white/[0.06] flex-shrink-0">
          <div className="flex items-center gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="Sense Grain" className="w-8 h-8 rounded-lg object-cover flex-shrink-0 shadow-lg shadow-green-900/40" />
            <div className="leading-none">
              <span className="text-[15px] font-bold text-white tracking-tight block">Sense Grain</span>
              <span className="text-[9px] text-white/30 tracking-widest uppercase block mt-0.5">Monitoring</span>
            </div>
          </div>
        </div>

        {/* ── Nav ── */}
        <nav className="flex-1 overflow-y-auto py-5 px-3 flex flex-col gap-0">
          {isAdmin ? (
            /* Admin sees only the Admin Panel link */
            <div>
              <p className="text-[9px] font-bold text-white/25 tracking-widest uppercase px-3 mb-3">
                Administration
              </p>
              <Link
                href="/admin"
                onClick={close}
                className={cn(
                  'flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-all duration-200 group relative overflow-hidden',
                  pathname === '/admin'
                    ? 'bg-amber-900/60 text-amber-200 shadow-sm'
                    : 'text-white/50 hover:text-white hover:bg-white/[0.07]',
                )}
              >
                {pathname === '/admin' && (
                  <span className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-5 bg-amber-400 rounded-r-full" />
                )}
                <span className={cn(
                  'flex-shrink-0 transition-colors duration-200',
                  pathname === '/admin' ? 'text-amber-300' : 'text-white/35 group-hover:text-white/70',
                )}>
                  <svg className="w-[17px] h-[17px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                  </svg>
                </span>
                <span className="flex-1 truncate">Admin Panel</span>
                <span className="text-[8px] font-bold px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/20">
                  SUPER
                </span>
              </Link>
            </div>
          ) : (
            /* Regular users see full navigation */
            <div>
              <p className="hidden lg:block text-[9px] font-bold text-white/25 tracking-widest uppercase px-3 mb-3">
                Navigation
              </p>
              <p className="lg:hidden text-[9px] font-bold text-white/25 tracking-widest uppercase px-3 mb-3">
                More
              </p>
              <ul className="space-y-px">
                {navItems.map((item) => {
                  const isActive = pathname === item.href;
                  return (
                    <li key={item.href} className={mobileDrawerHrefs.has(item.href) ? '' : 'hidden lg:block'}>
                      <Link
                        href={item.href}
                        onClick={close}
                        className={cn(
                          'flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-all duration-200 group relative overflow-hidden',
                          isActive
                            ? 'bg-[#1f5135] text-white shadow-sm shadow-green-900/30'
                            : 'text-white/50 hover:text-white hover:bg-white/[0.07]',
                        )}
                      >
                        {isActive && (
                          <span className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-5 bg-green-300 rounded-r-full" />
                        )}
                        <span className={cn(
                          'flex-shrink-0 transition-colors duration-200',
                          isActive ? 'text-white' : 'text-white/35 group-hover:text-white/70',
                        )}>
                          {item.icon(isActive)}
                        </span>
                        <span className="flex-1 truncate">{item.label}</span>
                        {item.label === 'Alerts' && activeAlertCount > 0 && (
                          <span className="flex-shrink-0 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[9px] font-bold flex items-center justify-center shadow-sm">
                            {activeAlertCount > 99 ? '99+' : activeAlertCount}
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </nav>

        {/* ── Signed-in user + sign out ── */}
        <UserFooter />
      </aside>
    </>
  );
}
