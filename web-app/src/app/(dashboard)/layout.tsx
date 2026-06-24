'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { getAuth, signOut } from 'firebase/auth';
import firebaseApp from '@/config/firebase';
import { Sidebar } from '@/components/layout/Sidebar';
import { SidebarProvider } from '@/contexts/SidebarContext';
import { HeaderProvider } from '@/contexts/HeaderContext';
import { UserProvider } from '@/contexts/UserContext';
import { LiveDataProvider } from '@/contexts/LiveDataContext';
import { useAuth } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';

// ─── Mobile bottom navigation ─────────────────────────────────────────────────

const BOTTOM_TABS = [
  {
    href: '/dashboard',
    label: 'Home',
    icon: (active: boolean) => (
      <svg className="w-5 h-5" viewBox="0 0 24 24" fill={active ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="7" height="7" rx="1.5" opacity={active ? 0.9 : 1} />
        <rect x="14" y="3" width="7" height="7" rx="1.5" opacity={active ? 0.6 : 1} />
        <rect x="3" y="14" width="7" height="7" rx="1.5" opacity={active ? 0.6 : 1} />
        <rect x="14" y="14" width="7" height="7" rx="1.5" opacity={active ? 0.9 : 1} />
      </svg>
    ),
  },
  {
    href: '/monitor',
    label: 'Monitor',
    icon: () => (
      <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
      </svg>
    ),
  },
  {
    href: '/alerts',
    label: 'Alerts',
    icon: () => (
      <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
        <path d="M13.73 21a2 2 0 0 1-3.46 0" />
      </svg>
    ),
  },
  {
    href: '/analytics',
    label: 'Analytics',
    icon: () => (
      <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <line x1="18" y1="20" x2="18" y2="10" />
        <line x1="12" y1="20" x2="12" y2="4" />
        <line x1="6" y1="20" x2="6" y2="14" />
      </svg>
    ),
  },
  {
    href: '/predictions',
    label: 'Predict',
    icon: () => (
      <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
        <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
        <line x1="12" y1="22.08" x2="12" y2="12" />
      </svg>
    ),
  },
];

function BottomNav() {
  const pathname = usePathname();
  return (
    <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white border-t border-gray-200" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
      <div className="flex items-stretch">
        {BOTTOM_TABS.map((tab) => {
          const isActive = pathname === tab.href;
          return (
            <Link key={tab.href} href={tab.href} className={cn('relative flex-1 flex flex-col items-center justify-center gap-1 pt-2.5 pb-2.5 min-h-[56px] select-none transition-colors duration-150', isActive ? 'text-[#1f5135]' : 'text-gray-400 active:text-gray-600')}>
              {isActive && <span className="absolute top-0 left-1/2 -translate-x-1/2 w-7 h-[2px] bg-[#1f5135] rounded-full" />}
              <span className="relative flex items-center justify-center">{tab.icon(isActive)}</span>
              <span className={cn('text-[9px] font-semibold leading-none tracking-wide', isActive ? 'text-[#1f5135]' : 'text-gray-400')}>{tab.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

// ─── Pending approval screen ───────────────────────────────────────────────────

function PendingApprovalScreen({ email, onSignOut }: { email: string; onSignOut: () => void }) {
  return (
    <div className="h-screen flex items-center justify-center bg-gray-50 p-6">
      <div className="max-w-md w-full bg-white rounded-2xl shadow-xl ring-1 ring-black/[0.06] p-8 text-center">
        <div className="w-16 h-16 rounded-full bg-amber-50 flex items-center justify-center mx-auto mb-5">
          <svg className="w-8 h-8 text-amber-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="10"/>
            <polyline points="12 6 12 12 16 14"/>
          </svg>
        </div>
        <h1 className="text-[20px] font-bold text-gray-900 mb-2">Account Pending Approval</h1>
        <p className="text-[13px] text-gray-500 leading-relaxed mb-2">
          Your account <strong className="text-gray-700">{email}</strong> has been registered and is waiting for admin approval.
        </p>
        <p className="text-[12px] text-gray-400 mb-6">
          You will get full access once the admin reviews and approves your account. This usually takes a short time.
        </p>
        <button
          onClick={onSignOut}
          className="w-full h-10 rounded-xl bg-gray-100 text-[12px] font-semibold text-gray-600 hover:bg-gray-200 transition-colors"
        >
          Sign out
        </button>
      </div>
    </div>
  );
}

// ─── Rejected screen ──────────────────────────────────────────────────────────

function RejectedScreen({ email, reason, onSignOut }: { email: string; reason?: string; onSignOut: () => void }) {
  return (
    <div className="h-screen flex items-center justify-center bg-gray-50 p-6">
      <div className="max-w-md w-full bg-white rounded-2xl shadow-xl ring-1 ring-black/[0.06] p-8 text-center">
        <div className="w-16 h-16 rounded-full bg-red-50 flex items-center justify-center mx-auto mb-5">
          <svg className="w-8 h-8 text-red-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="10"/>
            <line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>
          </svg>
        </div>
        <h1 className="text-[20px] font-bold text-gray-900 mb-2">Account Not Approved</h1>
        <p className="text-[13px] text-gray-500 leading-relaxed mb-2">
          The account <strong className="text-gray-700">{email}</strong> was not approved by the admin.
        </p>
        {reason && (
          <div className="bg-red-50 rounded-xl p-3 mb-4 text-left">
            <p className="text-[11px] font-bold text-red-700 mb-1">Reason:</p>
            <p className="text-[12px] text-red-600">{reason}</p>
          </div>
        )}
        <button
          onClick={onSignOut}
          className="w-full h-10 rounded-xl bg-gray-100 text-[12px] font-semibold text-gray-600 hover:bg-gray-200 transition-colors"
        >
          Sign out
        </button>
      </div>
    </div>
  );
}

// ─── Spinner ──────────────────────────────────────────────────────────────────

function Spinner() {
  return (
    <div className="h-screen flex items-center justify-center bg-gray-50">
      <svg className="w-6 h-6 animate-spin text-emerald-600" viewBox="0 0 24 24" fill="none">
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
      </svg>
    </div>
  );
}

// ─── Layout ───────────────────────────────────────────────────────────────────

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { user, loading, approvalStatus, rejectionReason, isAdmin } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!loading && !user) router.replace('/login');
    if (!loading && user && isAdmin && pathname !== '/admin') router.replace('/admin');
  }, [user, loading, isAdmin, pathname, router]);

  // Show spinner while auth+approval loads
  if (loading || !user || approvalStatus === null) return <Spinner />;

  // Admin always has access
  if (!isAdmin) {
    const handleSignOut = async () => {
      await signOut(getAuth(firebaseApp));
      router.replace('/login');
    };

    if (approvalStatus === 'pending') {
      return <PendingApprovalScreen email={user.email ?? ''} onSignOut={handleSignOut} />;
    }
    if (approvalStatus === 'rejected') {
      return <RejectedScreen email={user.email ?? ''} reason={rejectionReason} onSignOut={handleSignOut} />;
    }
  }

  return (
    <UserProvider>
      <LiveDataProvider>
        <HeaderProvider>
          <SidebarProvider>
            <div className="h-screen overflow-hidden bg-gray-50">
              <Sidebar />
              <div className={`lg:pl-60 h-full flex flex-col overflow-hidden ${isAdmin ? '' : 'pb-14 lg:pb-0'}`}>
                {children}
              </div>
              {!isAdmin && <BottomNav />}
            </div>
          </SidebarProvider>
        </HeaderProvider>
      </LiveDataProvider>
    </UserProvider>
  );
}
