import { withTenant } from '@/src/server/tenant/route';
import { queryOne } from '@/src/server/db';
import { getAccessContext, getAuthUser, jsonResponse, unauthorized, forbidden, badRequest, serverError } from '@/src/server/middleware';
import { requireSameOrigin } from '@/src/server/security';
import {
  DEFAULT_SEASONAL_THEME_SETTINGS,
  isSeasonalThemeId,
  isValidTimeZone,
  type SeasonalThemeRule,
  type SeasonalThemeSettings,
} from '@/app/lib/seasonal-theme';

async function canRead(req: Request) {
  const auth = await getAuthUser(req);
  if (!auth) return { auth: null, access: null };
  return { auth, access: await getAccessContext(auth) };
}

async function GETHandler(req: Request) {
  try {
    const { auth, access } = await canRead(req);
    if (!auth || !access) return unauthorized('لازم تسجّل الدخول الأول');
    if (!access.privileged && !access.permissions.includes('settings.read') && !access.permissions.includes('settings.write')) {
      return forbidden('غير مسموح بعرض إعدادات الكنيسة');
    }
    const row = await queryOne<{ value: unknown }>(
      `SELECT "value" FROM "church_settings" WHERE "key" = 'seasonal.theme' LIMIT 1`,
    );
    return jsonResponse({ data: normalizeStored(row?.value) });
  } catch (error) {
    console.error('[seasonal-theme] settings read failed:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر تحميل إعدادات المناسبات');
  }
}

async function PATCHHandler(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;
  try {
    const { auth, access } = await canRead(req);
    if (!auth || !access) return unauthorized('لازم تسجّل الدخول الأول');
    if (!access.privileged && !access.permissions.includes('settings.write')) {
      return forbidden('تعديل إعدادات المناسبات يحتاج صلاحية إعدادات الكنيسة');
    }
    const body = await req.json().catch(() => null);
    const settings = validateSettings(body);
    if (!settings) return badRequest('إعدادات المناسبات غير صالحة');

    await queryOne(
      `INSERT INTO "church_settings" ("key", "value", "updatedAt")
       VALUES ('seasonal.theme', $1::jsonb, now())
       ON CONFLICT ("key") DO UPDATE
         SET "value" = EXCLUDED."value", "updatedAt" = now()
       RETURNING "key"`,
      [JSON.stringify(settings)],
    );
    return jsonResponse({ data: settings });
  } catch (error) {
    console.error('[seasonal-theme] settings save failed:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر حفظ إعدادات المناسبات');
  }
}

function normalizeStored(value: unknown): SeasonalThemeSettings {
  const settings = validateSettings(value);
  return settings ?? DEFAULT_SEASONAL_THEME_SETTINGS;
}

function validateSettings(value: unknown): SeasonalThemeSettings | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.enabled !== 'boolean') return null;
  if (raw.timeZone !== null && (typeof raw.timeZone !== 'string' || !isValidTimeZone(raw.timeZone))) return null;
  if (raw.language !== 'auto' && raw.language !== 'ar' && raw.language !== 'en') return null;
  if (!Array.isArray(raw.rules) || raw.rules.length > 5) return null;

  const ids = new Set<string>();
  const rules: SeasonalThemeRule[] = [];
  for (const entry of raw.rules) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    const rule = entry as Record<string, unknown>;
    if (!isSeasonalThemeId(rule.id) || rule.id === 'default' || ids.has(rule.id)) return null;
    if (typeof rule.enabled !== 'boolean' || !Number.isInteger(rule.priority) || Number(rule.priority) < 0 || Number(rule.priority) > 1000) return null;
    if (rule.startDate !== null && !isDateKey(rule.startDate)) return null;
    if (rule.endDate !== null && !isDateKey(rule.endDate)) return null;
    if ((rule.startDate === null) !== (rule.endDate === null)) return null;
    if (typeof rule.startDate === 'string' && typeof rule.endDate === 'string' && rule.startDate > rule.endDate) return null;
    ids.add(rule.id);
    rules.push({
      id: rule.id,
      enabled: rule.enabled,
      priority: Number(rule.priority),
      startDate: rule.startDate as string | null,
      endDate: rule.endDate as string | null,
    });
  }

  if (raw.christmasMode !== undefined && raw.christmasMode !== 'off' && raw.christmasMode !== 'optional' && raw.christmasMode !== 'on') return null;

  return {
    enabled: raw.enabled,
    timeZone: raw.timeZone as string | null,
    language: raw.language,
    rules,
    christmasMode: (raw.christmasMode as 'off' | 'optional' | 'on' | undefined) ?? 'optional',
  };
}

function isDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export const GET = withTenant(GETHandler);
export const PATCH = withTenant(PATCHHandler);
