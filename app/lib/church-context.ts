/**
 * Church context for the authentication screens.
 *
 * A church slug travels through every auth step as `?church=<slug>` so the
 * server can resolve the right tenant database. The slug is a *selection*, not
 * an identity: the server always re-resolves it, verifies the church is active,
 * and authorises the user inside that church's own database.
 *
 * Precedence: URL parameter → sessionStorage (convenience only) → nothing.
 * localStorage is deliberately not used: the context must not outlive the tab.
 */

export const CHURCH_SLUG_PATTERN = /^[a-z0-9-]{2,63}$/;

const CHURCH_STORAGE_KEY = "ss_church_slug";

export function normalizeChurchSlug(value: string | null | undefined): string | null {
  const slug = typeof value === "string" ? value.trim().toLowerCase() : "";
  return CHURCH_SLUG_PATTERN.test(slug) ? slug : null;
}

export function churchSlugFromSearch(search: string): string | null {
  if (!search) return null;
  try {
    return normalizeChurchSlug(new URLSearchParams(search).get("church"));
  } catch {
    return null;
  }
}

function storage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function readStoredChurchSlug(): string | null {
  const store = storage();
  if (!store) return null;
  try {
    return normalizeChurchSlug(store.getItem(CHURCH_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function rememberChurchSlug(slug: string | null): void {
  const store = storage();
  if (!store) return;
  try {
    const normalized = normalizeChurchSlug(slug);
    if (normalized) store.setItem(CHURCH_STORAGE_KEY, normalized);
    else store.removeItem(CHURCH_STORAGE_KEY);
  } catch {
    // Storage may be disabled (private mode / blocked cookies); the URL still
    // carries the church, so this is never fatal.
  }
}

/**
 * Resolve the church for the current screen. The URL parameter wins over a
 * remembered slug so a link always opens the church it points at.
 */
export function resolveChurchSlug(search: string): string | null {
  return churchSlugFromSearch(search) ?? readStoredChurchSlug();
}

/**
 * Add or replace the `church` parameter on an internal path while preserving
 * any other parameters (`next`, `email`, …).
 */
export function withChurchParam(path: string, slug: string | null): string {
  const normalized = normalizeChurchSlug(slug);
  const hashIndex = path.indexOf("#");
  const hash = hashIndex >= 0 ? path.slice(hashIndex) : "";
  const withoutHash = hashIndex >= 0 ? path.slice(0, hashIndex) : path;
  const queryIndex = withoutHash.indexOf("?");
  const base = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
  const params = new URLSearchParams(
    queryIndex >= 0 ? withoutHash.slice(queryIndex + 1) : "",
  );

  if (normalized) params.set("church", normalized);
  else params.delete("church");

  const query = params.toString();
  return `${base}${query ? `?${query}` : ""}${hash}`;
}
