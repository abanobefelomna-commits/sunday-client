import { queryOne } from './db';
import { requireTenantContext } from './tenant/context';

const localeColumnPromises = new Map<string, Promise<boolean>>();

/** Locale is an additive tenant migration, so older churches remain readable. */
export function userLocaleColumnAvailable(): Promise<boolean> {
  const tenantId = requireTenantContext().churchId;
  if (!localeColumnPromises.has(tenantId)) {
    const available = queryOne<{ present: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name = 'users' AND column_name = 'locale'
       ) AS present`,
    )
      .then((row) => Boolean(row?.present))
      .catch(() => false);
    localeColumnPromises.set(tenantId, available);
  }
  return localeColumnPromises.get(tenantId)!;
}

export function resetUserLocaleColumnCacheForTests(): void {
  localeColumnPromises.clear();
}
