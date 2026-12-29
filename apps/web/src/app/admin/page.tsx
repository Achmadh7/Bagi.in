'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { GoogleMark } from '@/components/GoogleMark';
import { apiFetch, ApiError } from '@/lib/api';
import { formatRupiah, STATUS_LABEL } from '@/lib/format';
import { getSupabaseBrowser } from '@/lib/supabase';

type AdminView = 'overview' | 'users' | 'statuses' | 'devices';
type PlatformFilter = 'all' | 'android' | 'ios_web' | 'none';
type SortKey = 'total_desc' | 'bills_desc' | 'name_asc';

interface StatusBucket {
  status: string;
  count: number;
  totalMinor: string;
}

interface AdminUserRow {
  id: string;
  displayName: string;
  email: string | null;
  createdAt: string;
  groupsCount: number;
  billsCreatedCount: number;
  totalBillMinor: string;
  devicePlatforms: string[];
}

interface AdminOverview {
  generatedAt: string;
  totals: {
    activeVolumeMinor: string;
    settledVolumeMinor: string;
    totalBillsCount: number;
    billsByStatus: StatusBucket[];
  };
  usage: {
    registeredUsers: number;
    deletedUsers: number;
    groupsCount: number;
    guestMembersCount: number;
    devicesByPlatform: Record<string, number>;
  };
  users: AdminUserRow[];
  usersTruncated: boolean;
}

const PLATFORM_LABEL: Record<string, string> = {
  android: 'Android',
  web: 'Web',
  ios_web: 'iOS Web',
};

const NAV_ITEMS: Array<{ id: AdminView; label: string }> = [
  { id: 'overview', label: 'Dashboard' },
  { id: 'users', label: 'Pengguna' },
  { id: 'statuses', label: 'Status tagihan' },
  { id: 'devices', label: 'Perangkat' },
];

function NavIcon({ id }: { id: AdminView }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.75,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    className: 'shrink-0',
  };
  if (id === 'overview') {
    return (
      <svg {...common}>
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </svg>
    );
  }
  if (id === 'users') {
    return (
      <svg {...common}>
        <circle cx="9" cy="8" r="3.5" />
        <path d="M3 19a6 6 0 0 1 12 0" />
        <path d="M16 11a3 3 0 1 0 0-6" />
        <path d="M18 14a5 5 0 0 1 3 5" />
      </svg>
    );
  }
  if (id === 'statuses') {
    return (
      <svg {...common}>
        <rect x="5" y="3" width="14" height="18" rx="2" />
        <path d="M9 8h6M9 12h6M9 16h4" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <rect x="6" y="3" width="12" height="18" rx="2.5" />
      <path d="M10.5 17.5h3" />
    </svg>
  );
}

function ToggleIcon() {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="m14 6-6 6 6 6" />
    </svg>
  );
}

const PLATFORM_FILTERS: Array<{ id: PlatformFilter; label: string }> = [
  { id: 'all', label: 'Semua' },
  { id: 'android', label: 'Android' },
  { id: 'ios_web', label: 'iOS Web' },
  { id: 'none', label: 'Belum push' },
];

function statusColor(status: string): string {
  switch (status) {
    case 'settled':
      return 'var(--web-ok)';
    case 'published':
      return 'var(--web-accent)';
    case 'claiming':
      return 'var(--web-warn)';
    case 'cancelled':
      return 'var(--web-bad)';
    default:
      return 'var(--web-draft)';
  }
}

function shortStatusLabel(status: string): string {
  if (status === 'claiming') return 'Klaim';
  if (status === 'published') return 'Belum lunas';
  return STATUS_LABEL[status] ?? status;
}

function formatRupiahCompact(minor: string | bigint): string {
  const value = typeof minor === 'bigint' ? minor : BigInt(minor || '0');
  if (value >= 1_000_000n) {
    const tenths = Number((value * 10n) / 1_000_000n) / 10;
    return `Rp${tenths.toFixed(1).replace('.', ',')}jt`;
  }
  if (value >= 1_000n) {
    return `Rp${(value / 1_000n).toString(10)}rb`;
  }
  return formatRupiah(value);
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

function calcPercent(part: bigint | number, whole: bigint | number): number {
  const p = typeof part === 'bigint' ? part : BigInt(part);
  const w = typeof whole === 'bigint' ? whole : BigInt(whole);
  if (w <= 0n) return 0;
  return Number((p * 100n) / w);
}

function statusBarPalette(status: string): { front: string; side: string; top: string } {
  switch (status) {
    case 'settled':
      return { front: '#0b7a50', side: '#075236', top: '#1da572' };
    case 'published':
      return { front: '#1456d9', side: '#0d3b96', top: '#3c77ec' };
    case 'claiming':
      return { front: '#d97706', side: '#995304', top: '#f09a32' };
    case 'cancelled':
      return { front: '#b42318', side: '#7d1810', top: '#d6453a' };
    default:
      return { front: '#64748b', side: '#475569', top: '#8494a9' };
  }
}

function StatusBarChart({ buckets }: { buckets: StatusBucket[] }) {
  const values = buckets.map((b) => BigInt(b.totalMinor || '0'));
  const maxVal = values.reduce((m, v) => (v > m ? v : m), 0n);
  const maxBarH = 120;

  return (
    <div
      className="web-bar3d-scene w-full overflow-x-clip"
      role="img"
      aria-label="Grafik balok 3D nominal per status tagihan"
    >
      <div className="web-bar3d-grid">
        {buckets.map((bucket, idx) => {
          const val = values[idx];
          const height =
            maxVal > 0n
              ? Math.max(val > 0n ? 14 : 6, Number((val * BigInt(maxBarH)) / maxVal))
              : 6;
          const colors = statusBarPalette(bucket.status);
          return (
            <div
              key={bucket.status}
              className="web-bar3d-wrap min-w-0"
              tabIndex={0}
              title={`${STATUS_LABEL[bucket.status] ?? bucket.status}: ${formatRupiah(val)} (${bucket.count} tagihan)`}
            >
              <span className="truncate whitespace-nowrap text-[11px] font-semibold tabular-nums sm:text-xs">
                {formatRupiahCompact(val)}
              </span>
              <div
                className="web-bar3d-col"
                style={
                  {
                    height: `${height}px`,
                    '--bar-c': colors.front,
                    '--bar-dark': colors.side,
                    '--bar-light': colors.top,
                  } as React.CSSProperties
                }
              >
                <div className="web-bar3d-front" />
                <div className="web-bar3d-side" />
                <div className="web-bar3d-top" />
              </div>
              <span
                className="max-w-full truncate text-center text-[11px] sm:text-xs"
                style={{ color: 'var(--web-muted)' }}
              >
                {shortStatusLabel(bucket.status)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PlatformDonut({ devices }: { devices: Record<string, number> }) {
  const segments = [
    { key: 'android', label: 'Android', count: devices.android ?? 0, color: '#1456d9' },
    { key: 'ios_web', label: 'iOS Web', count: devices.ios_web ?? 0, color: '#0b7a50' },
    { key: 'web', label: 'Web', count: devices.web ?? 0, color: '#d97706' },
  ];
  const total = segments.reduce((sum, s) => sum + s.count, 0);

  let gradient = 'var(--web-surface-alt)';
  if (total > 0) {
    let cursor = 0;
    const stops = segments
      .filter((s) => s.count > 0)
      .map((s) => {
        const start = cursor;
        cursor += (s.count / total) * 360;
        return `${s.color} ${start.toFixed(1)}deg ${cursor.toFixed(1)}deg`;
      });
    gradient = `conic-gradient(${stops.join(', ')})`;
  }

  return (
    <div className="flex flex-wrap items-center gap-6">
      <div className="web-ring3d-scene shrink-0">
        <div
          role="img"
          aria-label={`Diagram ring perangkat aktif: ${total} perangkat terdaftar`}
          className="web-ring3d-wrap web-ring3d-spinning"
        >
          <span className="web-ring3d-slice web-ring3d-base" style={{ background: gradient }} />
          <span className="web-ring3d-slice web-ring3d-mid2" style={{ background: gradient }} />
          <span className="web-ring3d-slice web-ring3d-mid1" style={{ background: gradient }} />
          <span className="web-ring3d-slice web-ring3d-cap" style={{ background: gradient }} />
        </div>
        <span className="web-ring3d-label" aria-hidden="true">
          <span className="text-xl font-semibold tabular-nums" style={{ color: 'var(--web-ink)' }}>
            {total}
          </span>
          <span className="text-xs" style={{ color: 'var(--web-muted)' }}>
            aktif
          </span>
        </span>
      </div>

      <div className="min-w-[160px] flex-1">
        <dl className="space-y-2.5 text-sm tabular-nums">
          {segments.map((seg) => (
            <div key={seg.key} className="flex items-center justify-between gap-3">
              <dt className="flex items-center gap-2">
                <span
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: seg.color }}
                />
                <span>{seg.label}</span>
              </dt>
              <dd className="font-medium">
                {seg.count}{' '}
                <span className="text-xs font-normal" style={{ color: 'var(--web-muted)' }}>
                  ({calcPercent(seg.count, total)}%)
                </span>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

function LiveClock() {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  if (!now) return null;

  const dateText = new Intl.DateTimeFormat('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(now);
  const timeText = new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
    .format(now)
    .replace(/\./g, ':');

  return (
    <div
      className="flex flex-wrap items-center gap-3 rounded-xl px-3.5 py-2 text-xs tabular-nums"
      style={{
        backgroundColor: 'var(--web-surface)',
        border: '1px solid var(--web-border)',
        color: 'var(--web-ink)',
      }}
      aria-label="Waktu dan tanggal saat ini"
    >
      <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: 'var(--web-muted)' }}>
        <svg
          width={14}
          height={14}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <path d="M16 2v4M8 2v4M3 10h18" />
        </svg>
        <time dateTime={now.toISOString().slice(0, 10)}>{dateText}</time>
      </span>
      <span aria-hidden="true" style={{ color: 'var(--web-border)' }}>
        |
      </span>
      <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: 'var(--web-accent)' }}>
        <svg
          width={14}
          height={14}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
        <time dateTime={now.toISOString()}>{timeText}</time>
      </span>
    </div>
  );
}

export default function AdminOverviewPage() {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [authState, setAuthState] = useState<'ready' | 'unauthenticated' | 'forbidden' | 'error'>('ready');
  const [message, setMessage] = useState('');

  const [view, setView] = useState<AdminView>('overview');
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>('all');
  const [sortKey, setSortKey] = useState<SortKey>('total_desc');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [account, setAccount] = useState<{
    name: string;
    email: string | null;
    avatarUrl: string | null;
  } | null>(null);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [confirmDeleteData, setConfirmDeleteData] = useState(false);
  const [accountBusy, setAccountBusy] = useState<'none' | 'logout' | 'data'>('none');
  const [accountNotice, setAccountNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && accountBusy === 'none') {
        setAccountMenuOpen(false);
        setConfirmDeleteData(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [accountMenuOpen, accountBusy]);

  async function handleAdminLogout() {
    setAccountBusy('logout');
    setAccountNotice(null);
    try {
      await getSupabaseBrowser().auth.signOut();
      setAccountMenuOpen(false);
      setConfirmDeleteData(false);
      setAccount(null);
      setData(null);
      setAuthState('unauthenticated');
    } catch (err) {
      setAccountNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Gagal keluar dari akun.',
      });
    } finally {
      setAccountBusy('none');
    }
  }

  async function handleAdminDeleteAllData() {
    setAccountBusy('data');
    setAccountNotice(null);
    try {
      const { data: sessionData } = await getSupabaseBrowser().auth.getSession();
      const token = sessionData.session?.access_token ?? null;
      if (!token) {
        setAccountMenuOpen(false);
        setConfirmDeleteData(false);
        setAccount(null);
        setAuthState('unauthenticated');
        return;
      }
      const res = await apiFetch<{
        deletedPaymentMethods: number;
        deletedDeviceTokens: number;
        deletedDraftBills: number;
        deletedSoloGroups: number;
        deletedSoloBills: number;
        keptSharedGroups: number;
      }>('/me/data', { method: 'DELETE', token });
      setConfirmDeleteData(false);
      const keptNote =
        res.keptSharedGroups > 0
          ? ` ${res.keptSharedGroups} grup bersama dipertahankan.`
          : '';
      setAccountNotice({
        tone: 'ok',
        text: `Data dihapus (${res.deletedSoloGroups} grup pribadi, ${res.deletedSoloBills + res.deletedDraftBills} tagihan/draf, ${res.deletedPaymentMethods} rekening/QRIS, ${res.deletedDeviceTokens} token).${keptNote}`,
      });
      await loadOverview();
    } catch (err) {
      setAccountNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Gagal menghapus semua data.',
      });
    } finally {
      setAccountBusy('none');
    }
  }

  async function handleGoogleLogin() {
    setLoginBusy(true);
    setLoginError('');
    try {
      const supabase = getSupabaseBrowser();
      try {
        window.sessionStorage.setItem('bagiin_auth_next', '/admin');
      } catch {
        // Ignore storage restriction; callback falls back to '/'.
      }
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/auth/callback`,
          queryParams: { prompt: 'select_account' },
        },
      });
      if (error) throw error;
    } catch (err) {
      setLoginBusy(false);
      setLoginError(err instanceof Error ? err.message : 'Gagal memulai login Google.');
    }
  }

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setAuthState('ready');
    setMessage('');
    try {
      const { data: sessionData } = await getSupabaseBrowser().auth.getSession();
      const session = sessionData.session;
      const token = session?.access_token ?? null;
      if (!token || !session) {
        setAccount(null);
        setAuthState('unauthenticated');
        return;
      }
      const meta = session.user.user_metadata as Record<string, unknown> | undefined;
      const email = session.user.email ?? null;
      const rawName =
        (typeof meta?.full_name === 'string' && meta.full_name.trim()) ||
        (typeof meta?.name === 'string' && meta.name.trim()) ||
        (email ? email.split('@')[0] : 'Admin');
      const rawAvatar =
        (typeof meta?.avatar_url === 'string' && meta.avatar_url.trim()) ||
        (typeof meta?.picture === 'string' && meta.picture.trim()) ||
        null;
      setAccount({ name: rawName, email, avatarUrl: rawAvatar });
      const res = await apiFetch<AdminOverview>('/admin/overview', { token });
      setData(res);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setAuthState('forbidden');
        setMessage(err.message);
      } else if (err instanceof ApiError && err.status === 401) {
        setAuthState('unauthenticated');
      } else {
        setAuthState('error');
        setMessage(err instanceof Error ? err.message : 'Gagal memuat data monitoring.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const filteredUsers = useMemo(() => {
    if (!data) return [];
    const needle = query.trim().toLowerCase();
    const list = data.users.filter((u) => {
      const matchPlatform =
        platformFilter === 'all' ||
        (platformFilter === 'none'
          ? u.devicePlatforms.length === 0
          : u.devicePlatforms.includes(platformFilter));
      const matchQuery =
        !needle ||
        u.displayName.toLowerCase().includes(needle) ||
        (u.email?.toLowerCase().includes(needle) ?? false);
      return matchPlatform && matchQuery;
    });

    if (sortKey === 'bills_desc') {
      return [...list].sort((a, b) => b.billsCreatedCount - a.billsCreatedCount);
    }
    if (sortKey === 'name_asc') {
      return [...list].sort((a, b) => a.displayName.localeCompare(b.displayName, 'id'));
    }
    return [...list].sort((a, b) => {
      const diff = BigInt(b.totalBillMinor || '0') - BigInt(a.totalBillMinor || '0');
      if (diff > 0n) return 1;
      if (diff < 0n) return -1;
      return 0;
    });
  }, [data, query, platformFilter, sortKey]);

  const reconciled = useMemo(() => {
    let groups = 0;
    let bills = 0;
    let volume = 0n;
    for (const u of filteredUsers) {
      groups += u.groupsCount;
      bills += u.billsCreatedCount;
      volume += BigInt(u.totalBillMinor || '0');
    }
    return { count: filteredUsers.length, groups, bills, volume };
  }, [filteredUsers]);

  const totalUserVolume = useMemo(() => {
    if (!data) return 0n;
    return data.users.reduce((sum, u) => sum + BigInt(u.totalBillMinor || '0'), 0n);
  }, [data]);

  const totalDevices = useMemo(() => {
    if (!data) return 0;
    return Object.values(data.usage.devicesByPlatform).reduce((a, b) => a + b, 0);
  }, [data]);

  const cancelledBucket = useMemo(() => {
    return data?.totals.billsByStatus.find((b) => b.status === 'cancelled');
  }, [data]);

  const usersWithoutPush = useMemo(() => {
    if (!data) return 0;
    return data.users.filter((u) => u.devicePlatforms.length === 0).length;
  }, [data]);

  function resetFilters() {
    setQuery('');
    setPlatformFilter('all');
  }

  function renderFilterBar() {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="admin-user-search" className="sr-only">
          Cari nama atau email pengguna
        </label>
        <input
          id="admin-user-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cari nama atau email"
          className="web-input min-h-11 min-w-[180px] flex-1 px-3 text-sm"
        />
        <label htmlFor="admin-user-sort" className="sr-only">
          Urutkan pengguna
        </label>
        <select
          id="admin-user-sort"
          value={sortKey}
          onChange={(e) => setSortKey(e.target.value as SortKey)}
          className="web-input min-h-11 px-3 text-sm"
        >
          <option value="total_desc">Nominal tertinggi</option>
          <option value="bills_desc">Tagihan terbanyak</option>
          <option value="name_asc">Nama A sampai Z</option>
        </select>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter platform perangkat">
          {PLATFORM_FILTERS.map((opt) => {
            const active = platformFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPlatformFilter(opt.id)}
                className={`${active ? 'web-btn-primary' : 'web-btn'} min-h-11 px-3 text-xs font-medium`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  function renderUsersTable() {
    if (!data) return null;
    if (data.users.length === 0) {
      return (
        <p className="p-6 text-sm" style={{ color: 'var(--web-muted)' }}>
          Belum ada pengguna terdaftar.
        </p>
      );
    }
    if (filteredUsers.length === 0) {
      return (
        <div className="space-y-3 p-6 text-sm" style={{ color: 'var(--web-muted)' }}>
          <p>Tidak ada pengguna yang cocok dengan pencarian atau filter platform ini.</p>
          <button type="button" onClick={resetFilters} className="web-btn min-h-11 px-4 text-xs font-medium">
            Reset filter
          </button>
        </div>
      );
    }

    return (
      <div className="overflow-x-auto">
        <table className="w-full min-w-[700px] border-collapse text-left text-sm">
          <caption className="sr-only">Daftar pengguna terdaftar dan kontribusi nominal aktif</caption>
          <thead style={{ backgroundColor: 'var(--web-surface-alt)' }}>
            <tr style={{ borderBottom: '1px solid var(--web-border)' }}>
              <th scope="col" className="web-sticky-col px-5 py-3 text-xs font-medium" style={{ color: 'var(--web-muted)' }}>
                Pengguna
              </th>
              <th scope="col" className="px-5 py-3 text-xs font-medium" style={{ color: 'var(--web-muted)' }}>
                Email
              </th>
              <th scope="col" className="px-5 py-3 text-xs font-medium" style={{ color: 'var(--web-muted)' }}>
                Platform
              </th>
              <th scope="col" className="px-5 py-3 text-right text-xs font-medium" style={{ color: 'var(--web-muted)' }}>
                Grup
              </th>
              <th scope="col" className="px-5 py-3 text-right text-xs font-medium" style={{ color: 'var(--web-muted)' }}>
                Tagihan
              </th>
              <th scope="col" className="px-5 py-3 text-right text-xs font-medium" style={{ color: 'var(--web-muted)' }}>
                Nominal aktif
              </th>
              <th scope="col" className="px-5 py-3 text-right text-xs font-medium" style={{ color: 'var(--web-muted)' }}>
                Bergabung
              </th>
            </tr>
          </thead>
          <tbody>
            {filteredUsers.map((u) => (
              <tr key={u.id} style={{ borderBottom: '1px solid var(--web-border)' }}>
                <th scope="row" className="web-sticky-col max-w-[220px] px-5 py-3 font-medium">
                  {u.displayName}
                </th>
                <td className="px-5 py-3" style={{ color: 'var(--web-muted)' }}>
                  {u.email ?? 'Tidak tersedia'}
                </td>
                <td className="px-5 py-3 text-xs">
                  {u.devicePlatforms.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {u.devicePlatforms.map((p) => (
                        <span
                          key={p}
                          className="rounded-md px-2 py-0.5 font-medium"
                          style={{
                            backgroundColor: 'var(--web-surface-alt)',
                            color: 'var(--web-ink)',
                          }}
                        >
                          {PLATFORM_LABEL[p] ?? p}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span style={{ color: 'var(--web-muted)' }}>Belum daftar push</span>
                  )}
                </td>
                <td className="px-5 py-3 text-right tabular-nums">{u.groupsCount}</td>
                <td className="px-5 py-3 text-right tabular-nums">{u.billsCreatedCount}</td>
                <td className="px-5 py-3 text-right font-semibold tabular-nums">
                  {formatRupiah(u.totalBillMinor)}
                </td>
                <td className="px-5 py-3 text-right text-xs tabular-nums" style={{ color: 'var(--web-muted)' }}>
                  {formatDate(u.createdAt)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot style={{ backgroundColor: 'var(--web-surface-alt)', borderTop: '1px solid var(--web-border)' }}>
            <tr>
              <th scope="row" className="web-sticky-col px-5 py-3 text-xs font-semibold">
                Subtotal ({reconciled.count}/{data.users.length} akun)
              </th>
              <td className="px-5 py-3 text-xs tabular-nums" colSpan={2} style={{ color: 'var(--web-muted)' }}>
                {calcPercent(reconciled.volume, totalUserVolume)}% dari nominal daftar ini
              </td>
              <td className="px-5 py-3 text-right text-xs font-semibold tabular-nums">
                {reconciled.groups}
              </td>
              <td className="px-5 py-3 text-right text-xs font-semibold tabular-nums">
                {reconciled.bills}
              </td>
              <td className="px-5 py-3 text-right text-xs font-semibold tabular-nums">
                {formatRupiah(reconciled.volume)}
              </td>
              <td className="px-5 py-3" />
            </tr>
          </tfoot>
        </table>
      </div>
    );
  }

  if (!loading && authState === 'unauthenticated') {
    return (
      <main className="web-shell web-gyro-stage flex items-center justify-center px-4 py-12">
        <div className="web-gyro" aria-hidden="true">
          <div className="web-gyro-ring web-gyro-r1" />
          <div className="web-gyro-ring web-gyro-r2" />
          <div className="web-gyro-ring web-gyro-r3" />
        </div>
        <section className="web-panel relative z-10 w-full max-w-md p-8 sm:p-10">
          <div className="flex items-center gap-2.5">
            <span
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sm font-semibold"
              style={{ backgroundColor: 'var(--web-accent)', color: 'var(--web-on-accent)' }}
            >
              B
            </span>
            <p className="text-sm font-semibold tracking-tight">Bagi.in Admin</p>
          </div>

          <h1 className="mt-7 text-2xl font-semibold tracking-tight">Selamat datang kembali</h1>

          <button
            type="button"
            onClick={() => void handleGoogleLogin()}
            disabled={loginBusy}
            className="web-btn mt-6 flex min-h-12 w-full items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
          >
            <GoogleMark />
            <span>{loginBusy ? 'Memproses...' : 'Lanjutkan dengan Google'}</span>
          </button>

          {loginError && (
            <p
              role="alert"
              className="mt-4 rounded-lg px-3 py-2.5 text-sm"
              style={{
                backgroundColor: '#fef3f2',
                color: 'var(--web-bad)',
                border: '1px solid #fecdca',
              }}
            >
              {loginError}
            </p>
          )}
        </section>
      </main>
    );
  }

  return (
    <div className="web-shell">
      <div className="mx-auto flex max-w-7xl flex-col gap-5 px-4 py-4 sm:px-6 lg:flex-row lg:items-start lg:gap-6">
        {/* Compact floating left rail sized to its tabs, collapsible on desktop and mobile */}
        <aside
          className={`web-float-nav sticky top-4 z-30 max-h-[calc(100dvh-2rem)] shrink-0 overflow-y-auto px-2.5 py-2.5 transition-[width] duration-200 ease-out ${
            navCollapsed ? 'lg:w-[68px]' : 'lg:w-[208px]'
          }`}
        >
          {/* Desktop header row inside rail */}
          <div className={`flex items-center justify-between gap-2 ${navCollapsed ? 'lg:flex-col lg:gap-2' : ''}`}>
            <button
              type="button"
              onClick={() => setView('overview')}
              title="Bagi.in Admin"
              aria-label="Bagi.in Admin"
              className={`flex min-h-11 items-center gap-2 px-1 text-left ${navCollapsed ? 'lg:justify-center lg:px-0' : ''}`}
            >
              <span
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm font-semibold"
                style={{ backgroundColor: 'var(--web-accent)', color: 'var(--web-on-accent)' }}
              >
                B
              </span>
              <span className={`text-sm font-semibold tracking-tight ${navCollapsed ? 'lg:hidden' : ''}`}>
                Bagi.in
              </span>
            </button>

            {/* Desktop collapse/expand toggle */}
            <button
              type="button"
              onClick={() => setNavCollapsed((prev) => !prev)}
              aria-expanded={!navCollapsed}
              aria-controls="admin-nav-list"
              aria-label={navCollapsed ? 'Buka sidebar menu' : 'Ciutkan sidebar menu'}
              title={navCollapsed ? 'Buka menu' : 'Ciutkan menu'}
              className="web-btn hidden min-h-9 min-w-9 items-center justify-center lg:inline-flex"
            >
              <span className={`inline-flex transition-transform duration-200 ${navCollapsed ? 'rotate-180' : ''}`}>
                <ToggleIcon />
              </span>
            </button>

            {/* Mobile menu toggle */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-expanded={mobileMenuOpen}
              aria-controls="admin-nav-list"
              className="web-btn min-h-11 px-3 text-xs font-medium lg:hidden"
            >
              {mobileMenuOpen ? 'Tutup' : 'Menu'}
            </button>
          </div>

          <nav
            id="admin-nav-list"
            aria-label="Navigasi monitoring"
            className={`mt-2.5 flex-col gap-1 ${mobileMenuOpen ? 'flex' : 'hidden'} lg:flex`}
          >
            {NAV_ITEMS.map((item) => {
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-active={active}
                  onClick={() => {
                    setView(item.id);
                    setMobileMenuOpen(false);
                  }}
                  aria-current={active ? 'page' : undefined}
                  aria-label={item.label}
                  title={navCollapsed ? item.label : undefined}
                  className={`web-nav-pill flex min-h-11 items-center gap-2.5 px-3 text-left text-sm font-medium ${
                    navCollapsed ? 'lg:justify-center lg:px-0' : ''
                  }`}
                >
                  <NavIcon id={item.id} />
                  <span className={`truncate whitespace-nowrap ${navCollapsed ? 'lg:hidden' : ''}`}>
                    {item.label}
                  </span>
                </button>
              );
            })}
          </nav>

          {account && (
            <button
              type="button"
              onClick={() => {
                setAccountNotice(null);
                setConfirmDeleteData(false);
                setAccountMenuOpen(true);
              }}
              aria-haspopup="dialog"
              aria-expanded={accountMenuOpen}
              aria-label={`Kelola akun ${account.name}`}
              title={`${account.name}${account.email ? ` (${account.email})` : ''}`}
              className={`web-nav-pill mt-2.5 w-full items-center gap-2.5 px-2 py-2 text-left ${
                mobileMenuOpen ? 'flex' : 'hidden'
              } lg:flex ${navCollapsed ? 'lg:justify-center lg:px-0' : ''}`}
              style={{ borderTop: '1px solid var(--web-border)', borderRadius: '10px' }}
            >
              {account.avatarUrl ? (
                <img
                  src={account.avatarUrl}
                  alt={account.name}
                  width={32}
                  height={32}
                  referrerPolicy="no-referrer"
                  className="h-8 w-8 shrink-0 rounded-full object-cover"
                  style={{ border: '1px solid var(--web-border)' }}
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold uppercase"
                  style={{ backgroundColor: 'var(--web-accent-soft)', color: 'var(--web-accent)' }}
                >
                  {account.name.charAt(0)}
                </span>
              )}
              <div className={`min-w-0 flex-1 ${navCollapsed ? 'lg:hidden' : ''}`}>
                <p className="truncate text-xs font-semibold" style={{ color: 'var(--web-ink)' }}>
                  {account.name}
                </p>
                {account.email && (
                  <p className="truncate text-[11px]" style={{ color: 'var(--web-muted)' }}>
                    {account.email}
                  </p>
                )}
              </div>
            </button>
          )}
        </aside>

        {accountMenuOpen && account && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-account-dialog-title"
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
            style={{ backgroundColor: 'rgba(14, 23, 38, 0.4)' }}
            onClick={() => {
              if (accountBusy === 'none') {
                setAccountMenuOpen(false);
                setConfirmDeleteData(false);
              }
            }}
          >
            <div
              className="web-panel w-full max-w-sm space-y-4 p-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-3">
                {account.avatarUrl ? (
                  <img
                    src={account.avatarUrl}
                    alt={account.name}
                    width={40}
                    height={40}
                    referrerPolicy="no-referrer"
                    className="h-10 w-10 shrink-0 rounded-full object-cover"
                    style={{ border: '1px solid var(--web-border)' }}
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold uppercase"
                    style={{ backgroundColor: 'var(--web-accent-soft)', color: 'var(--web-accent)' }}
                  >
                    {account.name.charAt(0)}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <h2 id="admin-account-dialog-title" className="truncate text-sm font-semibold">
                    {account.name}
                  </h2>
                  {account.email && (
                    <p className="truncate text-xs" style={{ color: 'var(--web-muted)' }}>
                      {account.email}
                    </p>
                  )}
                </div>
              </div>

              {accountNotice && (
                <p
                  role={accountNotice.tone === 'error' ? 'alert' : 'status'}
                  className="rounded-lg px-3 py-2 text-xs"
                  style={
                    accountNotice.tone === 'error'
                      ? { backgroundColor: '#fef3f2', color: 'var(--web-bad)', border: '1px solid #fecdca' }
                      : { backgroundColor: '#ecfdf3', color: 'var(--web-ok)', border: '1px solid #abefc6' }
                  }
                >
                  {accountNotice.text}
                </p>
              )}

              {confirmDeleteData ? (
                <div
                  role="alertdialog"
                  aria-label="Konfirmasi hapus semua data"
                  className="space-y-3 rounded-xl p-3"
                  style={{ backgroundColor: '#fef3f2', border: '1px solid #fecdca' }}
                >
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--web-bad)' }}>
                    Hapus semua rekening/QRIS, token notifikasi, draf, dan grup pribadi tanpa anggota
                    lain? Grup bersama tetap dijaga agar perhitungan teman tidak rusak.
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void handleAdminDeleteAllData()}
                      disabled={accountBusy !== 'none'}
                      className="min-h-10 flex-1 rounded-[10px] px-3 text-xs font-semibold disabled:opacity-50"
                      style={{ backgroundColor: 'var(--web-bad)', color: '#ffffff' }}
                    >
                      {accountBusy === 'data' ? 'Menghapus...' : 'Ya, Hapus Data'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteData(false)}
                      disabled={accountBusy !== 'none'}
                      className="web-btn min-h-10 px-3 text-xs font-medium disabled:opacity-50"
                    >
                      Batal
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => {
                      setAccountNotice(null);
                      setConfirmDeleteData(true);
                    }}
                    disabled={accountBusy !== 'none'}
                    className="web-btn min-h-11 w-full px-4 text-sm font-medium disabled:opacity-50"
                    style={{ color: 'var(--web-bad)' }}
                  >
                    Hapus semua data
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleAdminLogout()}
                    disabled={accountBusy !== 'none'}
                    className="web-btn min-h-11 w-full px-4 text-sm font-medium disabled:opacity-50"
                  >
                    {accountBusy === 'logout' ? 'Keluar...' : 'Keluar dari akun'}
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setAccountMenuOpen(false);
                  setConfirmDeleteData(false);
                }}
                disabled={accountBusy !== 'none'}
                className="web-btn min-h-10 w-full px-3 text-xs font-medium disabled:opacity-50"
                style={{ color: 'var(--web-muted)' }}
              >
                Tutup
              </button>
            </div>
          </div>
        )}

        <main className="min-w-0 flex-1 space-y-6 pb-8 lg:pt-2">
          {loading ? (
            <div className="web-panel p-6 text-sm" style={{ color: 'var(--web-muted)' }}>
              Memuat ringkasan data dari API...
            </div>
          ) : authState === 'forbidden' ? (
            <div className="web-panel max-w-lg space-y-3 p-6">
              <h1 className="text-lg font-semibold">Akses ditolak</h1>
              <p className="text-sm" style={{ color: 'var(--web-muted)' }}>
                {message || 'Akun ini tidak terdaftar sebagai admin.'} Tambahkan UUID akun Supabase
                kamu ke env <code>ADMIN_USER_IDS</code> di <code>apps/api</code> lalu deploy ulang.
              </p>
            </div>
          ) : authState === 'error' || !data ? (
            <div className="web-panel max-w-lg space-y-4 p-6">
              <h1 className="text-lg font-semibold">Gagal memuat data</h1>
              <p className="text-sm" style={{ color: 'var(--web-muted)' }}>
                {message || 'Terjadi kesalahan saat menghubungi server.'}
              </p>
              <button
                type="button"
                onClick={() => void loadOverview()}
                className="web-btn-primary min-h-11 px-4 text-sm font-semibold"
              >
                Coba lagi
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h1 className="text-2xl font-semibold tracking-tight">
                    {view === 'overview'
                      ? 'Dashboard'
                      : view === 'users'
                        ? 'Pengguna terdaftar'
                        : view === 'statuses'
                          ? 'Status tagihan'
                          : 'Perangkat aktif'}
                  </h1>
                  <p className="mt-0.5 text-sm tabular-nums" style={{ color: 'var(--web-muted)' }}>
                    {formatRupiah(data.totals.activeVolumeMinor)} nominal aktif,{' '}
                    {calcPercent(BigInt(data.totals.settledVolumeMinor), BigInt(data.totals.activeVolumeMinor))}%
                    sudah lunas. Diperbarui {formatDate(data.generatedAt)}.
                  </p>
                </div>
                <div className="flex flex-col items-start gap-2 sm:items-end">
                  {view === 'overview' && <LiveClock />}
                  <p className="text-xs tabular-nums" style={{ color: 'var(--web-muted)' }}>
                    {data.usage.registeredUsers} akun, {data.usage.guestMembersCount} tamu tanpa akun,{' '}
                    {data.usage.groupsCount} grup
                  </p>
                </div>
              </div>

              {(view === 'overview' || view === 'statuses') && (
                <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                  <div className={`web-panel p-5 ${view === 'overview' ? 'lg:col-span-7' : 'lg:col-span-12'}`}>
                    <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
                      <div>
                        <h2 className="text-base font-semibold">Volume per status</h2>
                        <p className="text-xs" style={{ color: 'var(--web-muted)' }}>
                          {data.totals.totalBillsCount} total tagihan. Dibatalkan (
                          {formatRupiah(cancelledBucket?.totalMinor ?? '0')}) dipisah dari nominal
                          aktif.
                        </p>
                      </div>
                      <span className="text-sm font-semibold tabular-nums" style={{ color: 'var(--web-ok)' }}>
                        Lunas {formatRupiah(data.totals.settledVolumeMinor)}
                      </span>
                    </div>
                    <StatusBarChart buckets={data.totals.billsByStatus} />
                  </div>

                  {view === 'overview' && (
                    <div className="web-panel p-5 lg:col-span-5">
                      <div className="mb-4">
                        <h2 className="text-base font-semibold">Perangkat aktif</h2>
                        <p className="text-xs" style={{ color: 'var(--web-muted)' }}>
                          {totalDevices} perangkat aktif terdaftar
                        </p>
                      </div>
                      <PlatformDonut devices={data.usage.devicesByPlatform} />
                    </div>
                  )}
                </section>
              )}

              {view === 'statuses' && (
                <section className="web-panel overflow-hidden" aria-label="Tabel rincian status tagihan">
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[440px] border-collapse text-left text-sm">
                      <thead style={{ backgroundColor: 'var(--web-surface-alt)' }}>
                        <tr style={{ borderBottom: '1px solid var(--web-border)' }}>
                          <th scope="col" className="px-5 py-3 text-xs font-medium" style={{ color: 'var(--web-muted)' }}>
                            Status
                          </th>
                          <th scope="col" className="px-5 py-3 text-right text-xs font-medium" style={{ color: 'var(--web-muted)' }}>
                            Jumlah tagihan
                          </th>
                          <th scope="col" className="px-5 py-3 text-right text-xs font-medium" style={{ color: 'var(--web-muted)' }}>
                            Total nominal
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.totals.billsByStatus.map((row) => (
                          <tr key={row.status} style={{ borderBottom: '1px solid var(--web-border)' }}>
                            <th scope="row" className="px-5 py-3 font-medium">
                              <span className="inline-flex items-center gap-2">
                                <span
                                  className="inline-block h-2.5 w-2.5 rounded-full"
                                  style={{ backgroundColor: statusColor(row.status) }}
                                />
                                {STATUS_LABEL[row.status] ?? row.status}
                              </span>
                            </th>
                            <td className="px-5 py-3 text-right tabular-nums">{row.count}</td>
                            <td className="px-5 py-3 text-right font-semibold tabular-nums">
                              {formatRupiah(row.totalMinor)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {view === 'devices' && (
                <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                  <div className="web-panel p-6 lg:col-span-7">
                    <h2 className="mb-4 text-base font-semibold">Sebaran perangkat aktif</h2>
                    <PlatformDonut devices={data.usage.devicesByPlatform} />
                  </div>
                  <div className="web-panel flex flex-col justify-between gap-4 p-6 lg:col-span-5">
                    <div className="space-y-3 text-sm tabular-nums">
                      <h2 className="text-base font-semibold">Ringkasan perangkat</h2>
                      <div className="flex justify-between py-2" style={{ borderBottom: '1px solid var(--web-border)' }}>
                        <span style={{ color: 'var(--web-muted)' }}>Akun terdaftar</span>
                        <span className="font-semibold">{data.usage.registeredUsers}</span>
                      </div>
                      <div className="flex justify-between py-2" style={{ borderBottom: '1px solid var(--web-border)' }}>
                        <span style={{ color: 'var(--web-muted)' }}>Akun belum daftar push</span>
                        <span className="font-semibold">{usersWithoutPush}</span>
                      </div>
                      <div className="flex justify-between py-2">
                        <span style={{ color: 'var(--web-muted)' }}>Akun dihapus</span>
                        <span className="font-semibold">{data.usage.deletedUsers}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPlatformFilter('none');
                        setView('users');
                      }}
                      className="web-btn min-h-11 px-4 text-xs font-medium"
                    >
                      Lihat akun tanpa push
                    </button>
                  </div>
                </section>
              )}

              {(view === 'overview' || view === 'users') && (
                <section className="web-panel overflow-hidden" aria-labelledby="users-heading">
                  <div
                    className="space-y-3 px-5 py-4"
                    style={{ borderBottom: '1px solid var(--web-border)' }}
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h2 id="users-heading" className="text-base font-semibold">
                        Pengguna terdaftar
                      </h2>
                      <span className="text-xs tabular-nums" style={{ color: 'var(--web-muted)' }}>
                        {data.usersTruncated
                          ? `Menampilkan ${reconciled.count} dari ${data.users.length} termuat (${data.usage.registeredUsers} total)`
                          : `${reconciled.count} dari ${data.users.length} akun`}
                      </span>
                    </div>
                    {renderFilterBar()}
                  </div>
                  {renderUsersTable()}
                </section>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
