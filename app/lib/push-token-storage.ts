export const PUSH_TOKEN_STORAGE_KEY = "ss_push_token";
export const PUSH_OWNER_STORAGE_KEY = "ss_push_owner";

/** Read and synchronously remove the stored token only for its recorded owner. */
export function takeStoredPushTokenForOwner(
  userId: string,
  storage?: Pick<Storage, "getItem" | "removeItem"> | null,
): string | null {
  if ((!storage && typeof window === "undefined") || !userId) return null;
  try {
    const store = storage ?? window.localStorage;
    const token = store.getItem(PUSH_TOKEN_STORAGE_KEY);
    const owner = store.getItem(PUSH_OWNER_STORAGE_KEY);
    store.removeItem(PUSH_TOKEN_STORAGE_KEY);
    store.removeItem(PUSH_OWNER_STORAGE_KEY);
    return token && owner === userId ? token : null;
  } catch {
    return null;
  }
}

export function clearStoredPushToken(
  storage?: Pick<Storage, "removeItem"> | null,
): void {
  if (!storage && typeof window === "undefined") return;
  try {
    const store = storage ?? window.localStorage;
    store.removeItem(PUSH_TOKEN_STORAGE_KEY);
    store.removeItem(PUSH_OWNER_STORAGE_KEY);
  } catch {
    // Storage can be blocked; the push client treats it as optional.
  }
}
