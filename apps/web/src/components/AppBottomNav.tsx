'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

interface AppBottomNavProps {
  groupId?: string;
}

export function AppBottomNav({ groupId }: AppBottomNavProps) {
  const pathname = usePathname();
  const isNewBill = pathname === '/bills/new';
  const isProfile = pathname === '/profile';
  const isGroups = !isNewBill && !isProfile;
  const newBillHref = groupId ? `/bills/new?groupId=${encodeURIComponent(groupId)}` : '/bills/new';

  return (
    <nav className="coui-bottom-nav" aria-label="Navigasi utama aplikasi">
      <div className="coui-bottom-nav-inner">
        <Link
          href="/"
          aria-current={isGroups ? 'page' : undefined}
          className="coui-bottom-nav-tab"
        >
          <svg
            width="21"
            height="21"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={isGroups ? 2.2 : 1.85}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="9" cy="8" r="3.5" />
            <path d="M3 19a6 6 0 0 1 12 0" />
            <path d="M16 11a3 3 0 1 0 0-6" />
            <path d="M18 14a5 5 0 0 1 3 5" />
          </svg>
          <span>Grup</span>
        </Link>

        <div className="flex items-center justify-center">
          <Link
            href={newBillHref}
            aria-current={isNewBill ? 'page' : undefined}
            aria-label="Buat bill baru"
            title="Buat Bill"
            className="coui-bottom-nav-fab"
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
          </Link>
        </div>

        <Link
          href="/profile"
          aria-current={isProfile ? 'page' : undefined}
          className="coui-bottom-nav-tab"
        >
          <svg
            width="21"
            height="21"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={isProfile ? 2.2 : 1.85}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="8" r="4" />
            <path d="M4 20a8 8 0 0 1 16 0" />
          </svg>
          <span>Profil</span>
        </Link>
      </div>
    </nav>
  );
}
