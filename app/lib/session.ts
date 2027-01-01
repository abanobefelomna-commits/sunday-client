/**
 * Presence cookie used by `proxy.ts` for server-side routing decisions.
 * It is httpOnly and never accepted by API routes for authorization; API
 * requests still require the signed access token + refresh cookie rotation.
 */
export const SESSION_COOKIE = "ss_session";
export const SESSION_COOKIE_VALUE = "1";
export const SESSION_COOKIE_PATH = "/";

/**
 * Presence of the chosen-role cookie, used by `proxy.ts` only to decide whether
 * to show the role screen. It is not an authorization input: the server checks
 * the role against live memberships on every API request.
 * Must match `ROLE_SELECTION_COOKIE` in `src/server/role-selection.ts`.
 */
export const ROLE_COOKIE = "ss_role";
