import type { AccessContext } from '../access';

/**
 * Pure push-notification policy. No database, Firebase or framework imports so
 * the rules below can be unit-tested and reused by both the server and the
 * service worker.
 *
 * Privacy rule: a push payload never carries a child name, a note, a phone
 * number, an email address or any user-entered text. Titles and bodies are
 * fixed catalogues; only a safe internal link is attached.
 */

export type PushKind = 'news' | 'video' | 'announcement' | 'weekly' | 'test' | 'problem' | 'synaxarium';

export const PUSH_COPY: Record<PushKind, { title: string; body: string; link: string }> = {
  news: {
    title: 'إعلان جديد من الكنيسة',
    body: 'نُشر إعلان جديد. افتح التطبيق للاطلاع على التفاصيل.',
    link: '/news',
  },
  video: {
    title: 'فيديو جديد من الكنيسة',
    body: 'نُشر فيديو جديد. افتح التطبيق لمشاهدته.',
    link: '/news',
  },
  announcement: {
    title: 'إعلان مهم من الكنيسة',
    body: 'نُشر إعلان مهم. افتح التطبيق للاطلاع على التفاصيل.',
    link: '/news',
  },
  weekly: {
    title: 'تذكير بالتحضير والاجتماع الأسبوعي',
    body: 'لا تنسَ تحضير الدرس وتسجيل الحضور لاجتماع الخدمة. افتح التطبيق الآن.',
    link: '/dashboard',
  },
  test: {
    title: 'إشعار تجريبي',
    body: 'إشعارات هذا الجهاز تعمل بنجاح.',
    link: '/notifications',
  },
  problem: {
    title: 'مشكلة جديدة في صندوق الفصل',
    body: 'وصلت مشكلة جديدة تحتاج متابعة الكاهن المسؤول. افتح التطبيق للاطلاع.',
    link: '/classes',
  },
  synaxarium: {
    title: 'السنكسار اليومي',
    body: 'تذكار قديسي اليوم متاح الآن. افتح الإشعارات للاطلاع.',
    link: '/notifications',
  },
};

const MAX_TEXT = 180;

/** Collapse control characters and strip markup from any dynamic string. */
export function sanitizePushText(value: unknown, maxLength = MAX_TEXT): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/**
 * Only same-origin absolute paths are allowed. Protocol-relative (`//host`),
 * external URLs and backslash tricks are rejected so a push can never open a
 * phishing page.
 */
export function isSafeInternalLink(link: unknown): link is string {
  if (typeof link !== 'string') return false;
  if (!link.startsWith('/') || link.startsWith('//')) return false;
  if (link.includes('\\') || link.includes('://')) return false;
  if (/[\u0000-\u001f\s]/.test(link)) return false;
  return link.length <= 200;
}

export interface PushPayload {
  notification: { title: string; body: string };
  data: { kind: PushKind; url: string };
  link: string;
}

/** Build the FCM payload for a notification kind (never includes user data). */
export function buildPushPayload(kind: PushKind, link?: string, bodyOverride?: string): PushPayload {
  const copy = PUSH_COPY[kind];
  const url = isSafeInternalLink(link) ? link : copy.link;
  return {
    notification: {
      title: copy.title,
      body: bodyOverride ? sanitizePushText(bodyOverride, MAX_TEXT) : copy.body,
    },
    data: { kind, url },
    link: url,
  };
}

export const FCM_MAX_TOKENS_PER_REQUEST = 400;

export type DevicePlatform = 'web' | 'android' | 'ios';

export const VALID_PLATFORMS: readonly DevicePlatform[] = ['web', 'android', 'ios'];

export function isValidFcmTokenFormat(token: unknown): token is string {
  if (typeof token !== 'string') return false;
  const trimmed = token.trim();
  if (trimmed.length < 20 || trimmed.length > 4096) return false;
  return !/\s/.test(trimmed);
}

export function normalizePlatform(platform: unknown): DevicePlatform | null {
  if (platform === undefined || platform === null || platform === '') return 'web';
  if (typeof platform !== 'string') return null;
  const normalized = platform.trim().toLowerCase();
  return (VALID_PLATFORMS as readonly string[]).includes(normalized)
    ? (normalized as DevicePlatform)
    : null;
}

const PERMANENT_ERROR_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/mismatched-credential',
]);

export function isPermanentFcmError(code: string | undefined): boolean {
  return typeof code === 'string' && PERMANENT_ERROR_CODES.has(code);
}

/** Mask a token so logs can never become a credential dump. */
export function maskDeviceToken(token: string): string {
  if (token.length <= 10) return '***';
  return `${token.slice(0, 4)}...${token.slice(-6)}`;
}

export interface ReminderSettings {
  enabled: boolean;
  /** 0 = Sunday … 5 = Friday (default), 6 = Saturday. */
  dayOfWeek: number;
  hour: number;
  minute: number;
  timezone: string;
}

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  enabled: true,
  dayOfWeek: 5,
  hour: 18,
  minute: 0,
  timezone: 'Africa/Cairo',
};

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
};

export interface ReminderSlot {
  due: boolean;
  slotKey: string;
  localDayOfWeek: number;
  localHour: number;
  timezone: string;
  timezoneFallback: boolean;
}

function zonedParts(now: Date, timeZone: string): {
  year: string; month: string; day: string; hour: number; weekday: number;
} {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    weekday: 'short',
  });
  const parts = formatter.formatToParts(now);
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  const rawHour = Number.parseInt(read('hour'), 10);
  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    hour: Number.isNaN(rawHour) ? 0 : rawHour % 24,
    weekday: WEEKDAY_INDEX[read('weekday')] ?? 0,
  };
}

/**
 * Decide whether the weekly reminder is due right now in the church's own
 * timezone. The cron runs hourly, so matching the configured hour (and not the
 * exact minute) keeps one attempt per local day; `slotKey` is the local date
 * and doubles as the dedupe key, which makes retries and overlapping cron
 * invocations harmless.
 */
export function reminderSlot(
  now: Date,
  settings: ReminderSettings,
): ReminderSlot {
  let timezone = settings.timezone;
  let fallback = false;
  let parts: ReturnType<typeof zonedParts>;
  try {
    parts = zonedParts(now, timezone);
  } catch {
    timezone = DEFAULT_REMINDER_SETTINGS.timezone;
    fallback = true;
    parts = zonedParts(now, timezone);
  }
  const slotKey = `${parts.year}-${parts.month}-${parts.day}`;
  const due =
    settings.enabled &&
    parts.weekday === settings.dayOfWeek &&
    parts.hour === settings.hour;
  return {
    due,
    slotKey,
    localDayOfWeek: parts.weekday,
    localHour: parts.hour,
    timezone,
    timezoneFallback: fallback,
  };
}

export function weeklyDedupeKey(churchId: string, slotKey: string): string {
  return `weekly:${churchId}:${slotKey}`;
}

export function newsDedupeKey(churchId: string, postId: string): string {
  return `news:${churchId}:${postId}`;
}

/** One push claim per issue; retries and later status changes stay silent. */
export function problemDedupeKey(churchId: string, problemId: string): string {
  return `problem:${churchId}:${problemId}`;
}

/**
 * Who may send a push to other people. A user can always test their own
 * device; reaching the whole church requires a privileged role or the
 * explicit `news.write` permission, and App Check never replaces this check.
 */
export function canSendChurchPush(
  access: Pick<AccessContext, 'privileged' | 'permissions'>,
): boolean {
  return access.privileged || (access.permissions?.includes('news.write') ?? false);
}

export function clampReminderDay(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value), 10);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 6 ? parsed : null;
}

export function clampReminderHour(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value), 10);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 23 ? parsed : null;
}

export function clampReminderMinute(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value), 10);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 59 ? parsed : null;
}

export function isSupportedTimezone(value: unknown): value is string {
  if (typeof value !== 'string' || value.length < 3 || value.length > 60) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}
