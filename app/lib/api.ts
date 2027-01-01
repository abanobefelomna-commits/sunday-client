import { takeStoredPushTokenForOwner } from "./push-token-storage";

/**
 * Tenant resolution failures are produced by the server before any route
 * handler runs. Keep the raw English text out of the UI.
 */
const TENANT_ERROR_MESSAGES: Record<string, string> = {
  TENANT_REQUIRED: "اختر كنيستك للمتابعة.",
  TENANT_NOT_FOUND: "هذه الكنيسة غير مسجّلة أو غير مفعّلة.",
  TENANT_MISMATCH: "الكنيسة المختارة لا تطابق هذا الرابط.",
  PLATFORM_UNAVAILABLE: "خدمة المنصة غير متاحة مؤقتًا. حاول مرة أخرى بعد قليل.",
  PLATFORM_CONFIGURATION_ERROR: "خدمة المنصة غير مهيأة حاليًا. تواصل مع إدارة المنصة.",
  PLATFORM_SCHEMA_NOT_READY: "مخطط قاعدة بيانات المنصة غير جاهز. تواصل مع إدارة المنصة.",
};

export interface NewsVideo {
  provider: "youtube" | "vimeo" | "file";
  url: string;
  embedUrl: string;
  videoId: string | null;
  thumbnailUrl: string | null;
}

export interface NewsItem {
  id: string;
  title: string | null;
  content: string;
  image: string | null;
  hasImage?: boolean;
  imageVersion?: string | null;
  isPinned: boolean;
  authorName: string | null;
  authorRole: string | null;
  authorId?: string | null;
  author?: {
    id: string;
    name: string;
    role: string;
    avatar: string | null;
    hasAvatar?: boolean;
  } | null;
  /** External video metadata only; video bytes are never stored. */
  videoUrl?: string | null;
  videoProvider?: "youtube" | "vimeo" | "file" | null;
  videoId?: string | null;
  videoThumbnail?: string | null;
  /** Real like/comment counts from the database; 0 when engagement schema is absent. */
  likesCount?: number;
  commentsCount?: number;
  /** Whether the signed-in member has liked this post. */
  likedByMe?: boolean;
  /** Owning service of the post, shown as a small source badge. */
  service?: NewsServiceBadge | null;
  createdAt: string;
  updatedAt: string;
}

export interface NewsServiceBadge {
  id: string;
  key: "sunday_school" | "preparatory" | "secondary";
  name: string;
}

export interface NewsResponse {
  data: NewsItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  /** Services this account may publish to (empty on legacy single-service churches). */
  publishableServices?: NewsServiceBadge[];
}

export interface NewsComment {
  id: string;
  newsId: string;
  content: string;
  authorId: string;
  authorName: string | null;
  authorRole: string | null;
  author: {
    id: string;
    name: string;
    role: string;
    avatar: string | null;
    hasAvatar?: boolean;
  } | null;
  createdAt: string;
  updatedAt: string;
  canDelete: boolean;
}

export interface NewsCommentsResponse {
  data: NewsComment[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface NewsLikeResponse {
  liked: boolean;
  likesCount: number;
}

export interface NewsCommentMutationResponse {
  comment: NewsComment;
  commentsCount: number;
}

export interface NewsCommentDeleteResponse {
  deletedId: string;
  commentsCount: number;
}

export interface ChurchIdentity {
  id: string;
  slug: string;
  name: string;
}

export type SelectableRoleKey = "priest" | "admin" | "class_leader" | "servant";

export interface RoleOption {
  role: SelectableRoleKey;
  /** Always empty for a priest, who works at church scope. */
  services: Array<{
    id: string;
    key: "sunday_school" | "preparatory" | "secondary";
    name: string;
  }>;
  requiresServiceSelection: boolean;
}

export interface RoleSelectionState {
  activeRole: SelectableRoleKey | null;
  availableRoles: RoleOption[];
  selectedServiceKey: string | null;
}

export interface AuthUser {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  role: string;
  grades?: string[];
  servantRole?: string;
  servantId?: string | null;
  classIds?: string[];
  ledClassIds?: string[];
  avatar?: string | null;
  hasAvatar?: boolean;
  avatarVersion?: string | null;
  permissions?: string[];
  /** Active services this account may switch between (multi-service churches). */
  services?: Array<{
    id: string;
    key: "sunday_school" | "preparatory" | "secondary";
    name: string;
  }>;
  /** Service currently selected by the persisted switcher, when any. */
  selectedServiceKey?: "sunday_school" | "preparatory" | "secondary" | null;
  /** True for a priest: every service is available, including an "all services" view. */
  canViewAllServices?: boolean;
  /** Role chosen after sign-in; null until the account has picked one. */
  activeRole?: SelectableRoleKey | null;
  /** Roles the account really holds (display only; the server decides access). */
  availableRoles?: RoleOption[];
  /** Optional account preference. The browser cookie remains the UI source of truth. */
  locale?: "ar" | "en" | null;
  /** Public church identity returned with login/refresh. */
  church?: ChurchIdentity;
}

const PRIVILEGED_USER_ROLES = new Set(["admin", "priest"]);
const PRIVILEGED_SERVANT_ROLES = new Set(["مسؤول", "أب كاهن"]);
export const CLASS_LEADER_ROLE = "قائد فصل";

/** True for the roles that may administer every class. */
export function isPrivilegedUser(user: AuthUser | null | undefined): boolean {
  if (!user) return false;
  return (
    PRIVILEGED_USER_ROLES.has(user.role) ||
    (!!user.servantRole && PRIVILEGED_SERVANT_ROLES.has(user.servantRole))
  );
}

/** True when the account is a class leader, even before a class is assigned. */
/** True when the account is a priest account or linked to the priest roster. */
export function isPriestUser(user: AuthUser | null | undefined): boolean {
  if (!user) return false;
  return user.role === "priest" || user.servantRole === "أب كاهن";
}

export function isClassLeaderUser(user: AuthUser | null | undefined): boolean {
  if (!user) return false;
  return (
    user.servantRole === CLASS_LEADER_ROLE ||
    (Array.isArray(user.ledClassIds) && user.ledClassIds.length > 0)
  );
}

/** Classes that define the user's visible scope. */
export function effectiveClassIds(user: AuthUser | null | undefined): string[] {
  if (!user) return [];
  if (Array.isArray(user.ledClassIds) && user.ledClassIds.length > 0) {
    return [...new Set(user.ledClassIds)];
  }
  return Array.isArray(user.classIds) ? [...new Set(user.classIds)] : [];
}

/** True when the user is allowed to publish or manage news. */
export function canWriteNews(user: AuthUser | null | undefined): boolean {
  if (!user) return false;
  return isPrivilegedUser(user) || Boolean(user.permissions?.includes('news.write'));
}

/**
 * True when the user may modify this class. Class leaders are strictly
 * limited to the classes they lead; other servants keep their assigned-class
 * write scope.
 */
export function canManageClass(
  user: AuthUser | null | undefined,
  classId: string | null | undefined,
): boolean {
  if (!user || !classId) return false;
  if (isPrivilegedUser(user)) return true;
  if (isClassLeaderUser(user)) {
    return (
      (Array.isArray(user.ledClassIds) && user.ledClassIds.includes(classId)) ||
      (Array.isArray(user.classIds) && user.classIds.includes(classId))
    );
  }
  return Array.isArray(user.classIds) && user.classIds.includes(classId);
}

/** True when the user may create/manage servants in at least one class. */
export function canManageServantsUI(user: AuthUser | null | undefined): boolean {
  if (!user) return false;
  return (
    isPrivilegedUser(user) ||
    user.permissions?.includes('servants.write') === true ||
    (isClassLeaderUser(user) && (user.ledClassIds?.length ?? 0) > 0)
  );
}

/**
 * True when the account may see servant phone numbers and email addresses.
 *
 * Mirrors the server rule: administration and explicit `servants.write` only.
 * A class leader without those does not receive contact details.
 */
export function canViewServantContactUI(user: AuthUser | null | undefined): boolean {
  if (!user) return false;
  if (isPrivilegedUser(user)) return true;
  if (isClassLeaderUser(user)) return false;
  return user.permissions?.includes('servants.write') === true;
}

/** True when the user may manage this specific servant record. */
export function canManageServantRecordUI(
  user: AuthUser | null | undefined,
  servant: { role?: string | null; classes?: Array<{ id: string }> } | null | undefined,
): boolean {
  if (!user || !servant) return false;
  if (isPrivilegedUser(user)) return true;
  if (isClassLeaderUser(user)) {
    if (servant.role !== "خادم") return false;
    const led = user.ledClassIds ?? [];
    return (
      led.length > 0 &&
      (servant.classes ?? []).some((item) => led.includes(item.id))
    );
  }
  return user.permissions?.includes('servants.write') === true;
}

export interface ClassItem {
  id: string;
  name: string;
  grade: string;
  academicYear: string;
  description?: string | null;
  image?: string | null;
  hasImage?: boolean;
  imageVersion?: string | null;
  isActive?: boolean;
  sortOrder?: number;
  leadServantId?: string | null;
  isClassLeader?: boolean;
  leadServant?: {
    id: string;
    name: string;
  } | null;
  priests?: Array<{ id: string; name: string }>;
  canManagePriests?: boolean;
  servants?: Array<{
    id: string;
    name: string;
    phone: string;
    role: string;
    isClassLeader?: boolean;
  }>;
  children?: Array<{
    id: string;
    name: string;
    phone?: string;
  }>;
  childrenCount?: number;
  servantsCount?: number;
  createdAt?: string;
  /** False when the class is visible in the directory but not openable by this user. */
  canEnter?: boolean;
}

export interface ChildItem {
  id: string;
  name: string;
  birthDate?: string;
  gender?: 'male' | 'female';
  address?: string | null;
  parentName?: string | null;
  parentPhone?: string;
  phone?: string;
  notes?: string | null;
  avatar?: string | null;
  hasAvatar?: boolean;
  avatarVersion?: string | null;
  classId?: string | null;
  class?: {
    id: string;
    name: string;
    grade?: string;
  } | null;
  assignedServantId?: string | null;
  assignedServant?: { id: string; name: string | null } | null;
  createdAt?: string;
}

export interface ServantItem {
  id: string;
  name: string;
  /** Omitted by the API unless the viewer may see contact details. */
  phone?: string;
  email?: string | null;
  role: string;
  avatar?: string | null;
  hasAvatar?: boolean;
  avatarVersion?: string | null;
  classes?: ClassItem[];
  generalService?: boolean;
  createdAt?: string;
  lastTransfer?: {
    fromClassId: string;
    fromClassName: string;
    toClassId: string;
    toClassName: string;
    at: string;
  } | null;
}

export interface AttendanceRecord {
  id: string;
  childId: string;
  classId: string;
  date: string;
  status: 'present' | 'absent' | 'late' | 'excused';
  notes?: string | null;
  recordedBy?: string | null;
  recordedByName?: string | null;
  child?: {
    id: string;
    name: string;
  };
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL !== undefined ? process.env.NEXT_PUBLIC_API_URL : '';

/**
 * Typed API failure. Route handlers answer with `{ message, code }` and a few
 * endpoints (such as login) add an `error` marker and contextual fields, so the
 * raw payload is kept for callers that need to branch on it.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly data: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    code: string | null = null,
    data: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export function getImageUrl(imagePath?: string | null): string {
  if (!imagePath) return '';
  if (
    imagePath.startsWith('http://') ||
    imagePath.startsWith('https://') ||
    imagePath.startsWith('data:')
  ) {
    return imagePath;
  }
  return `${API_BASE}${imagePath.startsWith('/') ? '' : '/'}${imagePath}`;
}

export function getStoredUser(): AuthUser | null {
  if (typeof window === 'undefined') return null;
  // Remove an access token left by older builds; browser storage is profile
  // cache only and never an authentication credential.
  localStorage.removeItem('ss_token');
  try {
    const raw = localStorage.getItem('ss_user');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthUser & {
      user?: AuthUser;
      church?: ChurchIdentity;
    };
    if (parsed.user && typeof parsed.user === 'object') {
      return parsed.church
        ? { ...parsed.user, church: parsed.church }
        : parsed.user;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function setStoredUser(user: AuthUser): void {
  if (typeof window === 'undefined') return;
  const previous = getStoredUser();
  localStorage.removeItem('ss_token');

  // `/api/auth/me` does not repeat the church payload; keep the known church
  // for the same account instead of dropping the tenant scope on refresh.
  const nextUser: AuthUser =
    !user.church && previous?.church && previous.id === user.id
      ? { ...user, church: previous.church }
      : user;

  localStorage.setItem('ss_user', JSON.stringify(nextUser));
  window.dispatchEvent(new Event('ss:identity-change'));

  // Persist/adopt the church slug used for cache scoping. A changed church
  // clears IndexedDB before its rows can be read under the new tenant.
  void import('./tenant-scope')
    .then(({ adoptTenantSlug }) => adoptTenantSlug(nextUser.church?.slug))
    .catch(() => undefined);

  // If a different user logs into this browser without an explicit prior
  // logout, immediately purge any leftover offline queue/cache from the
  // previous user and clear SW page caches.
  if (previous && previous.id && previous.id !== user.id) {
    import('./offline-db')
      .then(({ clearUserOfflineData }) => clearUserOfflineData(previous.id))
      .catch(() => undefined);
    import('./data-cache')
      .then(({ clearDataCache }) => clearDataCache())
      .catch(() => undefined);
    import('./sync-engine').then(({ resetSyncState }) => resetSyncState()).catch(() => undefined);
    clearServiceWorkerCaches();
  }
}

function clearServiceWorkerCaches(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();

  const tasks: Promise<unknown>[] = [];

  if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
    const controller = navigator.serviceWorker.controller;
    tasks.push(
      new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 400);
        try {
          const channel = new MessageChannel();
          channel.port1.onmessage = () => {
            window.clearTimeout(timer);
            resolve();
          };
          controller.postMessage({ type: 'CLEAR_DATA' }, [channel.port2]);
        } catch {
          controller.postMessage({ type: 'CLEAR_DATA' });
          window.clearTimeout(timer);
          resolve();
        }
      }),
    );
  }

  // Belt-and-suspenders: delete only this app's old page caches directly in
  // case the SW controller wasn't attached yet. Current worker versions do
  // not cache authenticated HTML, but this also cleans up legacy page caches.
  if ('caches' in window) {
    tasks.push(
      window.caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys
              .filter((k) => k.startsWith('ss-pages-'))
              .map((k) => window.caches.delete(k)),
          ),
        )
        .catch(() => undefined),
    );
  }

  return Promise.all(tasks).then(() => undefined);
}

/**
 * Clear stored credentials, IndexedDB offline data, sync state, and SW caches.
 * Awaiting this before navigating away on logout guarantees user isolation.
 */
export async function clearStoredAuthAsync(): Promise<void> {
  if (typeof window === 'undefined') return;
  localStorage.removeItem('ss_token');
  localStorage.removeItem('ss_user');
  window.dispatchEvent(new Event('ss:identity-change'));

  const cleanup = Promise.all([
    import('./offline-db')
      .then(({ clearOfflineData }) => clearOfflineData())
      .catch(() => undefined),
    import('./offline-crypto')
      .then(({ clearOfflineEncryptionKeys }) => clearOfflineEncryptionKeys())
      .catch(() => undefined),
    import('./offline-outbox')
      .then(({ clearOutbox }) => clearOutbox())
      .catch(() => undefined),
    import('./data-cache')
      .then(({ clearDataCache }) => clearDataCache())
      .catch(() => undefined),
    import('./tenant-scope')
      .then(({ clearTenantScope }) => clearTenantScope())
      .catch(() => undefined),
    import('./sync-engine')
      .then(({ resetSyncState }) => resetSyncState())
      .catch(() => undefined),
    clearServiceWorkerCaches(),
  ]);

  // Bound cleanup wait so logout never stalls if IndexedDB is blocked.
  await Promise.race([
    cleanup,
    new Promise<void>((resolve) => window.setTimeout(resolve, 800)),
  ]);
}

export function clearStoredAuth(): void {
  if (typeof window === 'undefined') return;
  void clearStoredAuthAsync();
}

const PUBLIC_PAGE_PATHS = new Set([
  '/',
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/verify-otp',
  '/churches',
  '/join',
  '/privacy',
  '/terms',
  '/documentation',
]);

function isPublicPage(): boolean {
  if (typeof window === 'undefined') return true;
  const path = window.location.pathname;
  return PUBLIC_PAGE_PATHS.has(path) || path.startsWith('/register/church');
}

/**
 * Registry of active fetch AbortControllers so logout and page unload can
 * immediately free browser connections and prevent stale responses.
 */
const activeRequestControllers = new Set<AbortController>();
const DEFAULT_READ_TIMEOUT_MS = 20_000;
const DEFAULT_WRITE_TIMEOUT_MS = 30_000;

export function abortAllPendingRequests(): void {
  for (const controller of activeRequestControllers) {
    try {
      controller.abort(new DOMException('Request cancelled', 'AbortError'));
    } catch {
      controller.abort();
    }
  }
  activeRequestControllers.clear();
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    abortAllPendingRequests();
  });
}

const PENDING_CLEANUP_KEY = 'ss_pending_cleanup';

export function schedulePostLogoutCleanup(userId?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(PENDING_CLEANUP_KEY, userId || '1');
  } catch {
    // Storage may be blocked.
  }
}

export function runPendingPostLogoutCleanup(): void {
  if (typeof window === 'undefined') return;
  let pending: string | null = null;
  try {
    pending = localStorage.getItem(PENDING_CLEANUP_KEY);
    if (!pending) return;
    localStorage.removeItem(PENDING_CLEANUP_KEY);
  } catch {
    return;
  }
  const userId = pending === '1' ? null : pending;
  void clearStoredAuthAsync();
  void import('@/src/lib/firebase/messaging')
    .then(({ disablePushNotifications }) => disablePushNotifications(userId))
    .catch(() => undefined);
}

/**
 * Sends the browser through the server logout route so the httpOnly session
 * and refresh cookies are cleared before landing on the login screen. Without
 * this, the proxy would keep redirecting an expired session to the dashboard.
 */
function handleExpiredSession(): void {
  if (typeof window === 'undefined' || isPublicPage()) return;
  // Never wipe offline data or kick the user out while offline.
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  if (expiredSessionRedirect) return;
  expiredSessionRedirect = true;
  abortAllPendingRequests();
  const next = `${window.location.pathname}${window.location.search}`;
  schedulePostLogoutCleanup(getStoredUser()?.id ?? null);
  try {
    localStorage.removeItem('ss_token');
    localStorage.removeItem('ss_user');
  } catch {
    // Ignore blocked storage.
  }
  // Intentional full-page navigation: /logout is a server route handler that
  // clears the httpOnly cookies, so a client-side router transition would skip it.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign(`/logout?next=${encodeURIComponent(next)}`);
}

/** Prevents concurrent 401s from stacking multiple logout navigations. */
let expiredSessionRedirect = false;

let refreshPromise: Promise<boolean> | null = null;

export async function refreshAccessToken(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const res = await fetch('/api/auth/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: '{}',
        });
        if (!res.ok) return false;
        const data = (await res.json()) as {
          user?: AuthUser;
          church?: ChurchIdentity;
        };
        if (data.user) {
          setStoredUser(
            data.church ? { ...data.user, church: data.church } : data.user,
          );
          return true;
        }
        return false;
      } catch {
        return false;
      }
    })().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

/**
 * `fetch` for signed-in screens that need the raw Response. The access token
 * lives 15 minutes, so a 401 renews it once and repeats the request, the same
 * way `request()` does.
 */
export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const send = () => fetch(input, { credentials: 'same-origin', ...init });
  const response = await send();
  if (response.status !== 401) return response;
  if (await refreshAccessToken()) return send();
  handleExpiredSession();
  return response;
}

/** Auth endpoints that must never trigger token refresh or expired-session logout on 401. */
const AUTH_NO_REFRESH_ENDPOINTS = new Set([
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/refresh',
  '/api/auth/logout',
  '/api/auth/forgot-password',
  '/api/auth/reset-password',
  '/api/auth/church-code',
  '/api/auth/email-delivery-status',
]);

async function request<T>(
  endpoint: string,
  options: RequestInit = {},
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string>),
  };

  if (!(options.body instanceof FormData)) {
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
  }

  // App Check is opt-in and only attached to same-origin API calls. A failure
  // to obtain a token is ignored here; the server decides which routes require
  // it, and authentication/authorization remain mandatory regardless.
  if (
    endpoint.startsWith('/api/') &&
    process.env.NEXT_PUBLIC_FIREBASE_APP_CHECK_ENABLED === 'true'
  ) {
    try {
      const { getAppCheckHeaders } = await import('@/src/lib/firebase/app-check');
      Object.assign(headers, await getAppCheckHeaders());
    } catch {
      // App Check unavailable; the request proceeds without the header.
    }
  }

  // Member credentials and session cookies must always reach this Next.js
  // application, even when non-auth API calls use a configured API base URL.
  const base = endpoint.startsWith('/api/auth/') ? '' : API_BASE;
  const url = `${base}${endpoint.startsWith('/') ? '' : '/'}${endpoint}`;
  const endpointPath = endpoint.split('?')[0];
  const method = (options.method || 'GET').toUpperCase();
  const isRead = method === 'GET' || method === 'HEAD';
  const timeoutMs = isRead ? DEFAULT_READ_TIMEOUT_MS : DEFAULT_WRITE_TIMEOUT_MS;

  const send = async () => {
    const controller = new AbortController();
    let timedOut = false;
    activeRequestControllers.add(controller);

    const onExternalAbort = () => controller.abort(options.signal?.reason);
    if (options.signal) {
      if (options.signal.aborted) {
        activeRequestControllers.delete(controller);
        throw new DOMException('Aborted', 'AbortError');
      }
      options.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    const timer =
      typeof setTimeout === 'function'
        ? setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, timeoutMs)
        : null;

    try {
      return await fetch(url, {
        ...options,
        headers,
        signal: controller.signal,
        credentials: 'same-origin',
      });
    } catch (err) {
      if (timedOut) {
        throw new ApiError(
          'انتهت مهلة الطلب، تحقق من اتصال الإنترنت وحاول مرة أخرى.',
          408,
          'REQUEST_TIMEOUT',
        );
      }
      throw err;
    } finally {
      if (timer !== null) clearTimeout(timer);
      if (options.signal) options.signal.removeEventListener('abort', onExternalAbort);
      activeRequestControllers.delete(controller);
    }
  };

  let res = await send();

  if (res.status === 401 && !AUTH_NO_REFRESH_ENDPOINTS.has(endpointPath)) {
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      res = await send();
    } else {
      handleExpiredSession();
    }
  }

  if (!res.ok) {
    const errorData = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const rawMessage = Array.isArray(errorData.message)
      ? errorData.message.join(', ')
      : errorData.message;
    const code =
      typeof errorData.error === 'string'
        ? errorData.error
        : typeof errorData.code === 'string'
          ? errorData.code
          : null;
    // Tenant resolution errors are emitted by the server in English; show a
    // clear Arabic message instead of leaking the raw string.
    const message =
      (code && TENANT_ERROR_MESSAGES[code]) ||
      (typeof rawMessage === 'string' && rawMessage) ||
      `فشل الطلب (${res.status})`;
    throw new ApiError(message, res.status, code, errorData);
  }

  if (res.status === 204) {
    return {} as T;
  }

  return res.json();
}

// ======================== AUTH ========================

/** Read the runtime email availability flag without exposing provider settings. */
export async function getEmailDeliveryStatus(): Promise<boolean> {
  try {
    const result = await request<{ available?: boolean }>(
      '/api/auth/email-delivery-status',
      { cache: 'no-store' },
    );
    return result.available === true;
  } catch {
    return false;
  }
}

export interface LoginResult {
  user: AuthUser;
  church?: ChurchIdentity;
}

export async function loginUser(
  identifier: string,
  password: string,
  churchCode?: string,
  churchSlug?: string,
): Promise<LoginResult> {
  const isEmail = identifier.includes('@');
  const church = churchSlug?.trim().toLowerCase() || undefined;

  // Email/password credentials are verified by POST /api/auth/login against
  // the Argon2id hash in the church's own database. The server mints the
  // session; no third-party credential provider is involved.
  const payload = {
    ...(isEmail ? { email: identifier } : { phone: identifier }),
    password,
    ...(church ? { church } : {}),
    ...(churchCode?.trim() ? { churchCode: churchCode.trim() } : {}),
  };

  const data = await request<LoginResult>(
    '/api/auth/login',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );

  setStoredUser(
    data.church ? { ...data.user, church: data.church } : data.user,
  );
  return data;
}

export interface RegistrationResult {
  message: string;
  user: AuthUser;
  church?: ChurchIdentity;
  /** Set when the applicant requested an administrator/priest role. */
  roleRequest?: 'pending' | 'failed' | null;
}

export async function registerUser(payload: {
  name: string;
  email: string;
  phone: string;
  phoneCountry?: string;
  password: string;
  requestClassLeadership?: boolean;
  classId?: string;
  serviceKey?: string;
  churchCode?: string;
  churchSlug?: string;
  /** Intent only; the server never grants this role without Super Admin approval. */
  requestedRole?: 'admin' | 'priest';
}): Promise<RegistrationResult> {
  const result = await request<RegistrationResult>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  setStoredUser(
    result.church ? { ...result.user, church: result.church } : result.user,
  );
  return result;
}

export async function getCurrentUser(): Promise<AuthUser> {
  const user = await request<AuthUser>('/api/auth/me');
  if (user) setStoredUser(user);
  return user;
}

/** Roles the signed-in account really holds, and the one currently active. */
export async function getRoleOptions(): Promise<RoleSelectionState> {
  return request<RoleSelectionState>('/api/auth/select-role', { cache: 'no-store' });
}

/**
 * Choose the role (and the service, when the role has several). The server
 * re-validates both against the account's live memberships.
 */
export async function chooseRole(
  role: SelectableRoleKey,
  serviceKey?: string,
): Promise<{ activeRole: SelectableRoleKey; selectedServiceKey: string | null; redirectTo: string }> {
  return request('/api/auth/select-role', {
    method: 'POST',
    body: JSON.stringify({ role, ...(serviceKey ? { serviceKey } : {}) }),
  });
}

export async function updateUserProfile(
  id: string,
  payload: {
    name?: string;
    phone?: string;
    grades?: string[];
      locale?: "ar" | "en";
  },
): Promise<AuthUser> {
  const updated = await request<AuthUser>(`/api/users/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });

  const currentUser = getStoredUser();
  if (currentUser && currentUser.id === id) {
    setStoredUser({ ...currentUser, ...updated });
  }

  return updated;
}

export async function uploadUserAvatar(
  id: string,
  file: File,
): Promise<{ message: string; avatar: string }> {
  const formData = new FormData();
  formData.append('avatar', file);
  const res = await request<{ message: string; avatar: string }>(
    `/api/users/${id}/avatar`,
    {
      method: 'PATCH',
      body: formData,
    },
  );

  const currentUser = getStoredUser();
  if (currentUser && currentUser.id === id) {
    setStoredUser({ ...currentUser, avatar: res.avatar });
  }

  return res;
}

export async function deleteUserAvatar(
  id: string,
): Promise<{ message: string }> {
  const res = await request<{ message: string }>(`/api/users/${id}/avatar`, {
    method: 'DELETE',
  });

  const currentUser = getStoredUser();
  if (currentUser && currentUser.id === id) {
    setStoredUser({ ...currentUser, avatar: null });
  }

  return res;
}

export async function changeUserPassword(
  id: string,
  payload: { oldPassword: string; newPassword: string },
): Promise<{ message: string }> {
  return request(`/api/users/${id}/password`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function requestPasswordReset(
  email: string,
  churchSlug?: string,
): Promise<{ message: string }> {
  return request('/api/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({
      email,
      ...(churchSlug ? { church: churchSlug } : {}),
    }),
  });
}

export async function resetPassword(payload: {
  email: string;
  code: string;
  newPassword: string;
  church?: string;
}): Promise<{ message: string }> {
  return request('/api/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// ======================== NEWS ========================

export async function getNews(
  search?: string,
  page = 1,
  limit = 20,
  signal?: AbortSignal,
): Promise<NewsResponse> {
  const params = new URLSearchParams();
  if (search && search.trim()) params.append('search', search.trim());
  params.append('page', String(page));
  params.append('limit', String(limit));

  return request(`/api/news?${params.toString()}`, { cache: 'no-store', signal });
}

export async function createNews(
  data: {
    content: string;
    title?: string;
    isPinned?: boolean;
    imageFile?: File | null;
    /** External video URL (YouTube, Vimeo, or direct HTTPS MP4/WebM). */
    videoUrl?: string | null;
    /** Service the post is published from; validated on the server. */
    serviceKey?: string | null;
  },
): Promise<NewsItem> {
  const formData = new FormData();
  formData.append('content', data.content);
  if (data.serviceKey) {
    formData.append('serviceKey', data.serviceKey);
  }
  if (data.title && data.title.trim()) {
    formData.append('title', data.title.trim());
  }
  if (data.isPinned !== undefined) {
    formData.append('isPinned', String(data.isPinned));
  }
  if (data.imageFile) {
    formData.append('image', data.imageFile);
  }
  if (data.videoUrl && data.videoUrl.trim()) {
    formData.append('videoUrl', data.videoUrl.trim());
  }

  return request('/api/news', {
    method: 'POST',
    body: formData,
  });
}

export async function updateNews(
  id: string,
  data: {
    content: string;
    title: string;
    isPinned: boolean;
    imageFile?: File | null;
    removeImage?: boolean;
    videoUrl?: string | null;
    removeVideo?: boolean;
  },
): Promise<NewsItem> {
  const formData = new FormData();
  formData.append('content', data.content);
  formData.append('title', data.title);
  formData.append('isPinned', String(data.isPinned));
  if (data.imageFile) formData.append('image', data.imageFile);
  if (data.removeImage) formData.append('removeImage', 'true');
  if (data.videoUrl !== undefined && data.videoUrl !== null) {
    formData.append('videoUrl', data.videoUrl);
  }
  if (data.removeVideo) formData.append('removeVideo', 'true');

  return request(`/api/news/${id}`, {
    method: 'PATCH',
    body: formData,
  });
}

export async function deleteNews(id: string): Promise<void> {
  return request(`/api/news/${id}`, { method: 'DELETE' });
}

export async function likeNews(id: string): Promise<NewsLikeResponse> {
  return request(`/api/news/${id}/like`, { method: 'POST' });
}

export async function unlikeNews(id: string): Promise<NewsLikeResponse> {
  return request(`/api/news/${id}/like`, { method: 'DELETE' });
}

export async function getNewsComments(
  id: string,
  page = 1,
  limit = 20,
  signal?: AbortSignal,
): Promise<NewsCommentsResponse> {
  const params = new URLSearchParams();
  params.append('page', String(page));
  params.append('limit', String(limit));
  return request(`/api/news/${id}/comments?${params.toString()}`, {
    cache: 'no-store',
    signal,
  });
}

export async function createNewsComment(
  id: string,
  content: string,
): Promise<NewsCommentMutationResponse> {
  return request(`/api/news/${id}/comments`, {
    method: 'POST',
    body: JSON.stringify({ content }),
  });
}

export async function deleteNewsComment(
  newsId: string,
  commentId: string,
): Promise<NewsCommentDeleteResponse> {
  return request(`/api/news/${newsId}/comments/${commentId}`, {
    method: 'DELETE',
  });
}

// ======================== SYNAXARIUM ========================

export interface CopticDateInfo {
  year: number;
  month: number;
  day: number;
  monthNameAr: string;
  monthNameEn: string;
  key: string;
}

export interface SynaxariumEntry {
  id: string;
  copticMonth: number;
  copticDay: number;
  titleAr: string;
  titleEn: string | null;
  bodyAr: string;
  bodyEn: string | null;
  source: string | null;
  status: "draft" | "approved" | "archived";
  createdAt: string;
  updatedAt: string;
}

export interface SynaxariumTodayResponse {
  coptic: CopticDateInfo;
  dateKey: string;
  expiresAt: string;
  expiresInMs: number;
  entries: SynaxariumEntry[];
  available: boolean;
}

export async function getTodaySynaxarium(signal?: AbortSignal): Promise<SynaxariumTodayResponse> {
  return request('/api/synaxarium/today', { cache: 'no-store', signal });
}

export async function listSynaxariumEntries(
  status?: "draft" | "approved" | "archived",
): Promise<{ available: boolean; data: SynaxariumEntry[] }> {
  const params = new URLSearchParams();
  if (status) params.append('status', status);
  const query = params.toString();
  return request(`/api/synaxarium${query ? `?${query}` : ''}`, {
    cache: 'no-store',
  });
}

export async function createSynaxariumEntry(payload: {
  copticMonth: number;
  copticDay: number;
  titleAr: string;
  titleEn?: string;
  bodyAr: string;
  bodyEn?: string;
  source?: string;
}): Promise<{ data: SynaxariumEntry }> {
  return request('/api/synaxarium', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function approveSynaxariumEntry(
  id: string,
  note?: string,
): Promise<{ data: SynaxariumEntry }> {
  return request(`/api/synaxarium/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ action: 'approve', note }),
  });
}

export async function archiveSynaxariumEntry(id: string): Promise<{ success: boolean }> {
  return request(`/api/synaxarium/${id}`, { method: 'DELETE' });
}

// ======================== CLASSES ========================

export async function getClasses(
  search?: string,
  includeInactive = false,
  signal?: AbortSignal,
): Promise<ClassItem[]> {
  const params = new URLSearchParams();
  if (search && search.trim()) params.append('search', search.trim());
  if (includeInactive) params.append('includeInactive', 'true');
  const res = await request<ClassItem[] | { data: ClassItem[] }>(
    `/api/classes?${params.toString()}`,
    { cache: 'no-store', signal },
  );
  return Array.isArray(res) ? res : res.data || [];
}

export async function getClassDirectory(
  search?: string,
  includeInactive = false,
  signal?: AbortSignal,
): Promise<ClassItem[]> {
  const params = new URLSearchParams();
  if (search && search.trim()) params.append('search', search.trim());
  if (includeInactive) params.append('includeInactive', 'true');
  const res = await request<ClassItem[] | { data: ClassItem[] }>(
    `/api/classes/directory?${params.toString()}`,
    { cache: 'no-store', signal },
  );
  return Array.isArray(res) ? res : res.data || [];
}

export async function getClass(id: string): Promise<ClassItem> {
  return request(`/api/classes/${id}`, { cache: 'no-store' });
}

export async function createClass(data: {
  name: string;
  description?: string | null;
  serviceId?: string | null;
  serviceKey?: string | null;
}): Promise<ClassItem> {
  return request('/api/classes', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function updateClass(
  id: string,
  data: Partial<{
    name: string;
    description: string | null;
    isActive: boolean;
    sortOrder: number;
    leadServantId: string | null;
  }>,
): Promise<ClassItem> {
  return request(`/api/classes/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export async function reorderClasses(ids: string[]): Promise<void> {
  await request('/api/classes', {
    method: 'PATCH',
    body: JSON.stringify({ order: ids }),
  });
}

export async function restoreDefaultClasses(): Promise<void> {
  await request('/api/classes/restore-defaults', { method: 'POST' });
}

export async function deleteClass(id: string): Promise<void> {
  return request(`/api/classes/${id}`, { method: 'DELETE' });
}

export async function uploadClassImage(
  id: string,
  file: File,
): Promise<{ message: string; image: string }> {
  const { compressImageFile } = await import('./image-compress');
  const optimized = await compressImageFile(file, {
    maxDimension: 1280,
    quality: 0.8,
    maxBytes: 500 * 1024,
  });
  const formData = new FormData();
  formData.append('image', optimized);
  return request(`/api/classes/${id}/image`, {
    method: 'PATCH',
    body: formData,
  });
}

export async function deleteClassImage(
  id: string,
): Promise<{ message: string }> {
  return request(`/api/classes/${id}/image`, { method: 'DELETE' });
}

// ======================== CHILDREN ========================

export async function getChildren(paramsObj?: {
  search?: string;
  classId?: string;
  grade?: string;
  page?: number;
  limit?: number;
  signal?: AbortSignal;
}): Promise<{ data: ChildItem[]; total: number }> {
  const params = new URLSearchParams();
  if (paramsObj?.search) params.append('search', paramsObj.search);
  if (paramsObj?.classId) params.append('classId', paramsObj.classId);
  if (paramsObj?.grade) params.append('grade', paramsObj.grade);
  if (paramsObj?.page) params.append('page', String(paramsObj.page));
  if (paramsObj?.limit) params.append('limit', String(paramsObj.limit));

  const res = await request<{ data: ChildItem[]; total: number } | ChildItem[]>(
    `/api/children?${params.toString()}`,
    { cache: 'no-store', signal: paramsObj?.signal },
  );

  if (Array.isArray(res)) {
    return { data: res, total: res.length };
  }
  return res;
}

export async function getChild(id: string): Promise<ChildItem> {
  return request(`/api/children/${id}`, { cache: 'no-store' });
}

export async function createChild(data: {
  name: string;
  birthDate?: string;
  gender?: 'male' | 'female';
  parentPhone?: string | null;
  address?: string;
  parentName?: string;
  notes?: string;
  classId?: string;
  phone?: string;
  assignedServantId?: string | null;
}): Promise<ChildItem> {
  return request('/api/children', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function updateChild(
  id: string,
  data: Partial<{
    name: string;
    birthDate: string;
    gender: 'male' | 'female';
    parentPhone: string;
    address: string;
    parentName: string;
    notes: string;
    classId: string;
    phone: string;
    assignedServantId: string | null;
  }>,
): Promise<ChildItem> {
  return request(`/api/children/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export async function deleteChild(id: string): Promise<void> {
  return request(`/api/children/${id}`, { method: 'DELETE' });
}

// ======================== SERVANTS ========================

export async function getServants(
  search?: string,
  classId?: string,
  signal?: AbortSignal,
): Promise<{ data: ServantItem[]; total: number }> {
  const params = new URLSearchParams();
  if (search && search.trim()) params.append('search', search.trim());
  if (classId) params.append('classId', classId);
  const res = await request<{ data: ServantItem[]; total: number } | ServantItem[]>(
    `/api/servants?${params.toString()}`,
    { cache: 'no-store', signal },
  );
  if (Array.isArray(res)) {
    return { data: res, total: res.length };
  }
  return res;
}

export async function createServant(data: {
  name: string;
  phone: string;
  email?: string;
  role?: string;
  classIds?: string[];
  generalService?: boolean;
}): Promise<ServantItem> {
  return request('/api/servants', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function updateServant(
  id: string,
  data: {
    name?: string;
    phone?: string;
    email?: string | null;
    role?: string;
    classIds?: string[];
    generalService?: boolean;
  },
): Promise<ServantItem> {
  return request(`/api/servants/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export async function deleteServant(id: string): Promise<void> {
  return request(`/api/servants/${id}`, { method: 'DELETE' });
}

export type ServantMembershipAction =
  | 'promote'
  | 'cancel-promotion'
  | 'transfer'
  | 'cancel-transfer';

export interface ServantMembershipResult {
  success: boolean;
  action: ServantMembershipAction;
  classId?: string;
  className?: string;
  fromClassId?: string;
  fromClassName?: string;
  toClassId?: string;
  toClassName?: string;
  role?: string;
}

export async function updateServantMembership(
  id: string,
  action: ServantMembershipAction,
  classId: string,
  toClassId?: string,
): Promise<ServantMembershipResult> {
  return request(`/api/servants/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ action, classId, toClassId }),
  });
}

export async function uploadServantAvatar(
  id: string,
  file: File,
): Promise<{ message: string; avatar: string }> {
  const { compressImageFile } = await import('./image-compress');
  const optimized = await compressImageFile(file, {
    maxDimension: 256,
    quality: 0.8,
    maxBytes: 150 * 1024,
  });
  const formData = new FormData();
  formData.append('avatar', optimized);
  return request(`/api/servants/${id}/avatar`, {
    method: 'PATCH',
    body: formData,
  });
}

export async function deleteServantAvatar(
  id: string,
): Promise<{ message: string }> {
  return request(`/api/servants/${id}/avatar`, { method: 'DELETE' });
}

export async function bookServantVisitation(data: {
  childId: string;
  servantId: string;
  date: string;
}): Promise<{ id: string }> {
  return request('/api/visitations', {
    method: 'POST',
    body: JSON.stringify({ ...data, type: 'home_visit', status: 'planned' }),
  });
}

// ======================== ATTENDANCE ========================

export async function getAttendance(
  classId?: string,
  date?: string,
  signal?: AbortSignal,
  options?: { limit?: number; page?: number },
): Promise<AttendanceRecord[]> {
  const params = new URLSearchParams();
  if (classId) params.append('classId', classId);
  if (date) params.append('date', date);
  if (options?.limit) params.append('limit', String(options.limit));
  if (options?.page) params.append('page', String(options.page));

  const res = await request<AttendanceRecord[] | { data: AttendanceRecord[] }>(
    `/api/attendance?${params.toString()}`,
    { cache: 'no-store', signal },
  );
  return Array.isArray(res) ? res : res.data || [];
}

export async function recordAttendanceBulk(data: {
  classId: string;
  date: string;
  status?: 'present' | 'absent' | 'late' | 'excused';
  records: Array<{
    childId: string;
    status: 'present' | 'absent' | 'late' | 'excused';
    notes?: string;
  }>;
  notes?: string;
}): Promise<{ count: number; sessionId?: string; alerts?: number }> {
  return request('/api/attendance/bulk', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function clearAttendance(data: {
  classId: string;
  childId: string;
  date: string;
}): Promise<{ cleared: boolean }> {
  const params = new URLSearchParams({
    classId: data.classId,
    childId: data.childId,
    date: data.date,
  });
  return request(`/api/attendance?${params.toString()}`, { method: 'DELETE' });
}

export async function getAttendanceSummary(
  classId: string,
  date: string,
): Promise<{ total: number; present: number; absent: number; late: number; excused: number }> {
  const params = new URLSearchParams({ classId, date });
  return request(`/api/attendance/summary?${params.toString()}`, {
    cache: 'no-store',
  });
}

// ======================== STUDENT 360 ========================

export interface ResponsibleServant {
  id: string;
  name: string | null;
  phone: string | null;
  role: string;
  avatar?: string | null;
}

export interface StudentStats {
  attendanceRate: number | null;
  totalSessions: number;
  present: number;
  absent: number;
  late: number;
  excused: number;
  absencesLast30: number;
  currentStreak: number;
  lastAttendanceDate: string | null;
  lastVisitDate: string | null;
  openFollowUps: number;
  progressAverage: number | null;
  progressEntries: number;
}

export interface TimelineItem {
  id: string;
  type: 'attendance' | 'visitation' | 'follow_up' | 'activity' | 'progress' | 'note';
  title: string;
  description: string | null;
  date: string;
  status?: string | null;
  href?: string | null;
}

export interface StudentProfile {
  student: {
    id: string;
    name: string;
    birthDate: string;
    gender: string;
    parentPhone: string | null;
    parentName: string | null;
    address: string | null;
    notes: string | null;
    phone: string | null;
    avatar: string | null;
    classId: string | null;
    assignedServantId: string | null;
    createdAt: string;
    updatedAt: string;
    class: { id: string; name: string | null; grade: string | null } | null;
    assignedServant: { id: string; name: string | null } | null;
    responsibleServants: ResponsibleServant[];
  };
  stats: StudentStats;
  attendance: Array<{
    id: string;
    date: string;
    status: 'present' | 'absent' | 'late' | 'excused';
    notes: string | null;
    classId: string;
    className: string | null;
  }>;
  progress: Array<{
    id: string;
    subject: string;
    level: string;
    score: string | number | null;
    notes: string | null;
    assessedAt: string;
    assessorName: string | null;
  }>;
  visitations: Array<{
    id: string;
    date: string;
    type: string;
    status: string;
    notes: string | null;
    followUpDate: string | null;
    servantName: string | null;
    servantId: string | null;
  }>;
  followUps: FollowUpCase[];
  notes: StudentNote[];
  activities: Array<{
    id: string;
    followUpId: string;
    type: string;
    title: string;
    notes: string | null;
    occurredAt: string;
    actorName: string | null;
  }>;
  timeline: TimelineItem[];
  permissions: { canWrite: boolean; canViewPrivateNotes: boolean; manager: boolean };
}

export async function getStudentProfile(
  id: string,
  options?: { timelineLimit?: number; historyDays?: number },
): Promise<StudentProfile> {
  const params = new URLSearchParams();
  if (options?.timelineLimit) params.append('timelineLimit', String(options.timelineLimit));
  if (options?.historyDays) params.append('historyDays', String(options.historyDays));
  return request(`/api/children/${id}/profile?${params.toString()}`, { cache: 'no-store' });
}

// ======================== STUDENT NOTES ========================

export interface StudentNote {
  id: string;
  visibility: 'class' | 'leaders' | 'private';
  body: string;
  authorId: string | null;
  authorName?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export async function getStudentNotes(childId: string): Promise<{ data: StudentNote[] }> {
  return request(`/api/children/${childId}/notes`, { cache: 'no-store' });
}

export async function createStudentNote(
  childId: string,
  data: { body: string; visibility?: 'class' | 'leaders' | 'private' },
): Promise<StudentNote> {
  return request(`/api/children/${childId}/notes`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function updateStudentNote(
  childId: string,
  noteId: string,
  data: { body?: string; visibility?: 'class' | 'leaders' | 'private' },
): Promise<StudentNote> {
  return request(`/api/children/${childId}/notes/${noteId}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export async function deleteStudentNote(childId: string, noteId: string): Promise<void> {
  return request(`/api/children/${childId}/notes/${noteId}`, { method: 'DELETE' });
}

// ======================== EDUCATIONAL PROGRESS ========================

export interface EducationalProgress {
  id: string;
  subject: string;
  level: 'beginner' | 'growing' | 'proficient' | 'advanced';
  score: string | number | null;
  notes: string | null;
  assessedAt: string;
  assessorName?: string | null;
  createdAt?: string;
}

export async function getEducationalProgress(
  childId: string,
): Promise<{ data: EducationalProgress[] }> {
  return request(`/api/children/${childId}/progress`, { cache: 'no-store' });
}

export async function createEducationalProgress(
  childId: string,
  data: {
    subject: string;
    level: EducationalProgress['level'];
    score?: number | null;
    notes?: string | null;
    assessedAt?: string;
  },
): Promise<EducationalProgress> {
  return request(`/api/children/${childId}/progress`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function updateEducationalProgress(
  childId: string,
  progressId: string,
  data: Partial<{
    subject: string;
    level: EducationalProgress['level'];
    score: number | null;
    notes: string | null;
    assessedAt: string;
  }>,
): Promise<EducationalProgress> {
  return request(`/api/children/${childId}/progress/${progressId}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export async function deleteEducationalProgress(
  childId: string,
  progressId: string,
): Promise<void> {
  return request(`/api/children/${childId}/progress/${progressId}`, { method: 'DELETE' });
}

// ======================== FOLLOW-UPS ========================

export type FollowUpStatus = 'open' | 'in_progress' | 'resolved' | 'dismissed';
export type FollowUpPriority = 'low' | 'medium' | 'high';

export interface FollowUpCase {
  id: string;
  childId: string;
  classId: string | null;
  servantId: string | null;
  ruleId: string | null;
  visitationId: string | null;
  status: FollowUpStatus;
  priority: FollowUpPriority;
  source: 'rule' | 'manual' | 'visitation';
  reason: string;
  dueDate: string | null;
  resolvedAt: string | null;
  resolutionNotes: string | null;
  createdAt: string;
  updatedAt: string;
  isOverdue: boolean;
  child: { id: string; name: string };
  class: { id: string; name: string | null } | null;
  servant: { id: string; name: string | null } | null;
  activityCount: number;
  lastActivityAt: string | null;
}

export interface FollowUpSummary {
  open: number;
  inProgress: number;
  overdue: number;
  resolved: number;
  total: number;
}

export interface FollowUpListResponse {
  data: FollowUpCase[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    summary: FollowUpSummary;
  };
}

export async function getFollowUps(paramsObj?: {
  status?: FollowUpStatus | 'active';
  classId?: string;
  servantId?: string;
  priority?: FollowUpPriority;
  search?: string;
  overdue?: boolean;
  page?: number;
  limit?: number;
  signal?: AbortSignal;
}): Promise<FollowUpListResponse> {
  const params = new URLSearchParams();
  if (paramsObj?.status) params.append('status', paramsObj.status);
  if (paramsObj?.classId) params.append('classId', paramsObj.classId);
  if (paramsObj?.servantId) params.append('servantId', paramsObj.servantId);
  if (paramsObj?.priority) params.append('priority', paramsObj.priority);
  if (paramsObj?.search) params.append('search', paramsObj.search);
  if (paramsObj?.overdue) params.append('overdue', 'true');
  if (paramsObj?.page) params.append('page', String(paramsObj.page));
  if (paramsObj?.limit) params.append('limit', String(paramsObj.limit));
  return request(`/api/follow-ups?${params.toString()}`, {
    cache: 'no-store',
    signal: paramsObj?.signal,
  });
}

export interface FollowUpActivity {
  id: string;
  type: string;
  title: string;
  notes: string | null;
  occurredAt: string;
  actorName: string | null;
  actorId: string | null;
}

export interface FollowUpDetail {
  followUp: FollowUpCase;
  child: { id: string; name: string; classId: string | null; className: string | null };
  activities: FollowUpActivity[];
}

export async function getFollowUp(id: string): Promise<FollowUpDetail> {
  return request(`/api/follow-ups/${id}`, { cache: 'no-store' });
}

export async function createFollowUp(data: {
  childId: string;
  servantId?: string | null;
  priority?: FollowUpPriority;
  reason: string;
  dueDate?: string | null;
}): Promise<{ followUp: FollowUpCase }> {
  return request('/api/follow-ups', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function updateFollowUp(
  id: string,
  data: Partial<{
    status: FollowUpStatus;
    priority: FollowUpPriority;
    servantId: string | null;
    dueDate: string | null;
    resolutionNotes: string | null;
  }>,
): Promise<{ followUp: FollowUpCase }> {
  return request(`/api/follow-ups/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export async function addFollowUpActivity(
  id: string,
  data: { type: 'note' | 'call' | 'message' | 'visit'; title: string; notes?: string },
): Promise<{ activity: FollowUpActivity }> {
  return request(`/api/follow-ups/${id}/activities`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export interface FollowUpRule {
  id: string;
  code: string;
  name: string;
  description: string | null;
  ruleType: 'repeated_absence' | 'declining_attendance' | 'overdue_visitation' | 'pending_follow_up';
  threshold: number;
  windowDays: number;
  priority: FollowUpPriority;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export async function getFollowUpRules(): Promise<{ data: FollowUpRule[] }> {
  return request('/api/follow-ups/rules', { cache: 'no-store' });
}

export async function updateFollowUpRule(
  id: string,
  data: Partial<{ threshold: number; windowDays: number; isActive: boolean; priority: FollowUpPriority }>,
): Promise<{ rule: FollowUpRule }> {
  return request(`/api/follow-ups/rules/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export interface EvaluationAlert {
  childId: string;
  childName: string;
  ruleCode: string;
  reason: string;
  action: 'create' | 'notify';
  created: boolean;
}

export async function evaluateFollowUps(data?: {
  classId?: string;
  childId?: string;
  dryRun?: boolean;
}): Promise<{
  rules: number;
  evaluatedStudents: number;
  created: number;
  flagged: number;
  skipped: number;
  alerts: EvaluationAlert[];
  dryRun?: boolean;
}> {
  return request('/api/follow-ups/evaluate', {
    method: 'POST',
    body: JSON.stringify(data ?? {}),
  });
}

// ======================== ANALYTICS ========================

export interface AnalyticsBucket {
  bucket: string;
  total: number;
  present: number;
  absent: number;
  late: number;
  excused: number;
  rate?: number | null;
}

export interface AnalyticsOverview {
  filters: { from: string; to: string; classId: string | null };
  totals: {
    students: number;
    activeClasses: number;
    attendanceSessions: number;
    childrenWithAttendance: number;
    recordedRecords: number;
    attendanceRate: number | null;
  };
  distribution: {
    present: number;
    absent: number;
    late: number;
    excused: number;
    total: number;
  };
  weekly: AnalyticsBucket[];
  monthly: AnalyticsBucket[];
  classes: Array<{
    id: string;
    name: string;
    grade: string;
    students: number;
    total: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
    openFollowUps: number;
    rate: number | null;
  }>;
  followUps: {
    openCases: number;
    inProgressCases: number;
    overdueCases: number;
    assignedCases: number;
    unassignedCases: number;
    resolvedInRange: number;
    childrenWithOpenCases: number;
    activitiesInRange: number;
    workload: number;
  };
}

export async function getAnalyticsOverview(paramsObj?: {
  from?: string;
  to?: string;
  classId?: string;
  signal?: AbortSignal;
}): Promise<AnalyticsOverview> {
  const params = new URLSearchParams();
  if (paramsObj?.from) params.append('from', paramsObj.from);
  if (paramsObj?.to) params.append('to', paramsObj.to);
  if (paramsObj?.classId) params.append('classId', paramsObj.classId);
  return request(`/api/analytics/overview?${params.toString()}`, {
    cache: 'no-store',
    signal: paramsObj?.signal,
  });
}

// ======================== ATTENDANCE REPORTS & SESSIONS ========================

export interface AttendanceReport {
  range: { from: string; to: string };
  totals: {
    total: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
    students: number;
    rate: number | null;
  };
  weekly: AnalyticsBucket[];
  monthly: AnalyticsBucket[];
  classes: Array<{
    id: string;
    name: string;
    grade: string;
    students: number;
    total: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
    rate: number | null;
  }>;
}

export async function getAttendanceReport(paramsObj?: {
  from?: string;
  to?: string;
  classId?: string;
}): Promise<AttendanceReport> {
  const params = new URLSearchParams();
  if (paramsObj?.from) params.append('from', paramsObj.from);
  if (paramsObj?.to) params.append('to', paramsObj.to);
  if (paramsObj?.classId) params.append('classId', paramsObj.classId);
  return request(`/api/attendance/report?${params.toString()}`, { cache: 'no-store' });
}

export interface AttendanceSession {
  id: string;
  classId: string;
  date: string;
  notes: string | null;
  className: string | null;
  total: number;
  present: number;
  absent: number;
  late: number;
  excused: number;
  rate?: number | null;
  recordedBy: string | null;
  createdAt: string;
}

export async function getAttendanceSessions(paramsObj?: {
  classId?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  signal?: AbortSignal;
}): Promise<{ data: AttendanceSession[]; meta: { total: number } }> {
  const params = new URLSearchParams();
  if (paramsObj?.classId) params.append('classId', paramsObj.classId);
  if (paramsObj?.dateFrom) params.append('dateFrom', paramsObj.dateFrom);
  if (paramsObj?.dateTo) params.append('dateTo', paramsObj.dateTo);
  if (paramsObj?.limit) params.append('limit', String(paramsObj.limit));
  return request(`/api/attendance/sessions?${params.toString()}`, {
    cache: 'no-store',
    signal: paramsObj?.signal,
  });
}

export async function createAttendanceSession(data: {
  classId: string;
  date: string;
  notes?: string;
}): Promise<{ id: string; classId: string; date: string; notes: string | null }> {
  return request('/api/attendance/sessions', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

// ======================== NOTIFICATIONS ========================

export interface AppNotification {
  id: string;
  type:
    | 'follow_up_assigned'
    | 'follow_up_overdue'
    | 'follow_up_completed'
    | 'attendance_alert'
    | 'church_code'
    | 'class_problem_new'
    | 'news_published'
    | 'video_post_published'
    | 'church_announcement'
    | 'synaxarium_daily'
    | 'role_decision';
  title: string;
  body: string | null;
  entityType: string | null;
  entityId: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export async function getNotifications(paramsObj?: {
  unread?: boolean;
  limit?: number;
}): Promise<{ data: AppNotification[]; meta: { total: number; unread: number; limit: number } }> {
  const params = new URLSearchParams();
  if (paramsObj?.unread) params.append('unread', 'true');
  if (paramsObj?.limit) params.append('limit', String(paramsObj.limit));
  return request(`/api/notifications?${params.toString()}`, { cache: 'no-store' });
}

export async function markNotificationsRead(data: {
  ids?: string[];
  all?: boolean;
  read?: boolean;
}): Promise<{ message: string }> {
  return request('/api/notifications', {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export interface NotificationPreferences {
  followUpAssigned: boolean;
  followUpOverdue: boolean;
  followUpCompleted: boolean;
  attendanceAlert: boolean;
  churchCode: boolean;
  classProblems: boolean;
  pushEnabled: boolean;
  newsPublished: boolean;
  weeklyReminder: boolean;
  synaxarium: boolean;
  quietHoursEnabled: boolean;
  quietHoursStart: number;
  quietHoursEnd: number;
}

export interface ReminderSettings {
  enabled: boolean;
  dayOfWeek: number;
  hour: number;
  minute: number;
  timezone: string;
}

export interface PushSettingsResponse {
  settings: ReminderSettings;
  canManage: boolean;
  pushConfigured: boolean;
  timezone: string;
}

export async function registerPushToken(token: string, deviceId?: string): Promise<void> {
  await request('/api/push/tokens', {
    method: 'POST',
    body: JSON.stringify({ token, platform: 'web', deviceId }),
  });
}

export async function unregisterPushToken(token: string): Promise<void> {
  await request('/api/push/tokens', {
    method: 'DELETE',
    body: JSON.stringify({ token }),
    keepalive: true,
  });
}

/** Start an unload-safe server unregister request before a logout navigation. */
export function beginPushLogoutCleanup(userId: string | null | undefined): void {
  if (!userId) return;
  const token = takeStoredPushTokenForOwner(userId);
  if (!token) return;
  void unregisterPushToken(token).catch(() => undefined);
}

export async function sendTestPush(): Promise<{ ok: boolean; sent: number; failed: number; code?: string; message?: string }> {
  return request('/api/push/test', { method: 'POST' });
}

export async function getPushSettings(): Promise<PushSettingsResponse> {
  return request('/api/notifications/settings', { cache: 'no-store' });
}

export async function updatePushSettings(
  patch: Partial<ReminderSettings>,
): Promise<{ settings: ReminderSettings }> {
  return request('/api/notifications/settings', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function getNotificationPreferences(): Promise<NotificationPreferences> {
  return request('/api/notifications/preferences', { cache: 'no-store' });
}

export async function updateNotificationPreferences(
  data: Partial<NotificationPreferences>,
): Promise<NotificationPreferences> {
  return request('/api/notifications/preferences', {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

// ======================== CLASS PROBLEMS ========================

export type ClassProblemStatus = 'new' | 'in_progress' | 'resolved' | 'closed';
export type ClassProblemPriority = 'low' | 'medium' | 'high' | 'urgent';
export type ClassProblemCategory =
  | 'class_issue'
  | 'missing_resource'
  | 'student_issue'
  | 'attendance_issue'
  | 'technical_issue'
  | 'support_request'
  | 'general_request'
  | 'other';

export interface ClassProblemItem {
  id: string;
  classId: string;
  category: ClassProblemCategory;
  title: string;
  description: string;
  priority: ClassProblemPriority;
  status: ClassProblemStatus;
  resolutionNote: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  class: { id: string; name: string | null } | null;
  reporter: { id: string; name: string | null } | null;
  assignedToMe?: boolean;
  replies?: ClassProblemReply[];
}

export interface ClassProblemReply {
  id: string;
  authorId: string;
  authorName: string;
  authorRole: string;
  body: string;
  createdAt: string;
}

export interface ClassProblemListResponse {
  data: ClassProblemItem[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}

export async function getClassProblems(paramsObj?: {
  status?: ClassProblemStatus | 'active';
  classId?: string;
  priority?: ClassProblemPriority;
  search?: string;
  page?: number;
  limit?: number;
}): Promise<ClassProblemListResponse> {
  const params = new URLSearchParams();
  if (paramsObj?.status) params.append('status', paramsObj.status);
  if (paramsObj?.classId) params.append('classId', paramsObj.classId);
  if (paramsObj?.priority) params.append('priority', paramsObj.priority);
  if (paramsObj?.search) params.append('search', paramsObj.search);
  if (paramsObj?.page) params.append('page', String(paramsObj.page));
  if (paramsObj?.limit) params.append('limit', String(paramsObj.limit));
  return request(`/api/class-problems?${params.toString()}`, { cache: 'no-store' });
}

export async function getClassProblem(id: string): Promise<{ report: ClassProblemItem }> {
  return request(`/api/class-problems/${id}`, { cache: 'no-store' });
}

export async function createClassProblem(data: {
  classId: string;
  category: ClassProblemCategory;
  title: string;
  description: string;
  priority?: ClassProblemPriority;
}): Promise<{ report: ClassProblemItem }> {
  return request('/api/class-problems', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function updateClassProblem(
  id: string,
  data: {
    status?: ClassProblemStatus;
    priority?: ClassProblemPriority;
    resolutionNote?: string | null;
    reply?: string;
  },
): Promise<{ report: ClassProblemItem }> {
  return request(`/api/class-problems/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}
// ======================== CLASS PRIESTS ========================

export interface ClassPriest {
  id: string;
  name: string;
}

export async function getClassPriests(classId: string): Promise<{
  assigned: ClassPriest[];
  candidates: ClassPriest[];
  canManage: boolean;
}> {
  return request(`/api/classes/${classId}/priests`, { cache: 'no-store' });
}

export async function updateClassPriests(
  classId: string,
  userIds: string[],
): Promise<{ priests: ClassPriest[] }> {
  return request(`/api/classes/${classId}/priests`, {
    method: 'PUT',
    body: JSON.stringify({ userIds }),
  });
}

// ======================== CLASS LIBRARY ========================

export const CLASS_LIBRARY_CATEGORIES = [
  'lesson',
  'worksheet',
  'activity',
  'exam',
  'reference',
  'other',
] as const;

export type ClassLibraryCategory = (typeof CLASS_LIBRARY_CATEGORIES)[number];

export interface ClassLibraryFile {
  id: string;
  classId: string;
  title: string;
  description: string | null;
  category: ClassLibraryCategory;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedById: string | null;
  uploadedByName: string | null;
  createdAt: string;
  updatedAt: string;
}

export async function getClassLibrary(
  classId: string,
  paramsObj?: { search?: string; category?: ClassLibraryCategory },
): Promise<{ data: ClassLibraryFile[] }> {
  const params = new URLSearchParams();
  if (paramsObj?.search) params.append('search', paramsObj.search);
  if (paramsObj?.category) params.append('category', paramsObj.category);
  return request(`/api/classes/${classId}/library?${params.toString()}`, { cache: 'no-store' });
}

export async function uploadClassLibraryFile(
  classId: string,
  data: { file: File; title: string; description?: string; category: ClassLibraryCategory },
): Promise<{ file: ClassLibraryFile; message: string }> {
  const form = new FormData();
  form.append('file', data.file);
  form.append('title', data.title);
  form.append('description', data.description ?? '');
  form.append('category', data.category);
  return request(`/api/classes/${classId}/library`, {
    method: 'POST',
    body: form,
  });
}

export async function deleteClassLibraryFile(classId: string, fileId: string): Promise<{ message: string }> {
  return request(`/api/classes/${classId}/library/${fileId}`, { method: 'DELETE' });
}

export function classLibraryFileUrl(classId: string, fileId: string, inline = false): string {
  return `/api/classes/${classId}/library/${fileId}/download${inline ? '?inline=1' : ''}`;
}

/**
 * Fetch protected downloads with the HttpOnly session cookie and hand back a Blob.
 */
export async function fetchClassLibraryFileBlob(
  classId: string,
  fileId: string,
): Promise<Blob> {
  const send = () =>
    fetch(`${API_BASE}/api/classes/${classId}/library/${fileId}/download`, {
      credentials: 'same-origin',
      cache: 'no-store',
    });
  let res = await send();
  if (res.status === 401) {
    const refreshed = await refreshAccessToken();
    if (refreshed) res = await send();
    else handleExpiredSession();
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { message?: unknown };
    throw new ApiError(
      typeof data.message === 'string' ? data.message : 'تعذّر تحميل الملف',
      res.status,
    );
  }
  return res.blob();
}
