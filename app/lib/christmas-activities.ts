/**
 * Pure helpers for greeting-card recipients, phone normalization and sharing.
 * Client-only actions; nothing here uploads or logs recipient data.
 */

import { normalizePhone } from "./phone";

export interface RecipientUser {
  role?: string | null;
  servantRole?: string | null;
  permissions?: string[] | null;
}

export interface Recipient {
  id: string;
  name: string;
  phone: string;
  normalizedPhone: string;
  group: "parents" | "servants" | "manual";
  subtitle?: string;
}

export interface ParentSource {
  id: string;
  name?: string | null;
  parentName?: string | null;
  parentPhone?: string | null;
  class?: { id?: string; name?: string | null } | null;
}

export interface ServantSource {
  id: string;
  name?: string | null;
  phone?: string | null;
  role?: string | null;
}

const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

export function normalizeDigits(input: string): string {
  let output = "";
  for (const char of input) {
    const arabicIndex = ARABIC_INDIC_DIGITS.indexOf(char);
    if (arabicIndex >= 0) {
      output += String(arabicIndex);
      continue;
    }
    const persianIndex = PERSIAN_DIGITS.indexOf(char);
    if (persianIndex >= 0) {
      output += String(persianIndex);
      continue;
    }
    output += char;
  }
  return output;
}

/**
 * Normalizes an Egyptian mobile number to international digits without `+`
 * (e.g. `01012345678`, `+20 101 234 5678`, `0020 1012345678` -> `201012345678`).
 * Returns null for anything that is not a valid Egyptian mobile number.
 */
export function normalizeEgyptianPhone(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  let digits = normalizeDigits(String(raw)).replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("0020")) digits = digits.slice(2);
  if (digits.startsWith("20")) {
    // already international
  } else if (digits.startsWith("0")) {
    digits = `20${digits.slice(1)}`;
  } else if (digits.startsWith("1") && digits.length === 10) {
    digits = `20${digits}`;
  } else {
    return null;
  }
  return /^201[0125]\d{8}$/.test(digits) ? digits : null;
}

export function buildWhatsAppUrl(
  rawPhone: string | null | undefined,
  message: string,
): string | null {
  // Numbers outside Egypt are written with their country code (+ or 00).
  const typed = String(rawPhone ?? "").trim();
  const abroad = /^(\+|00)/.test(typed) ? normalizePhone(typed) : null;
  const phone = abroad?.startsWith("+") ? abroad.slice(1) : normalizeEgyptianPhone(rawPhone);
  if (!phone) return null;
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

export function canPickServantRecipients(user: RecipientUser | null | undefined): boolean {
  if (!user) return false;
  if (user.role === "admin" || user.role === "priest") return true;
  return user.servantRole === "مسؤول" || user.servantRole === "أب كاهن";
}

export function canShareParentContacts(user: RecipientUser | null | undefined): boolean {
  if (!user) return false;
  if (canPickServantRecipients(user)) return true;
  if (!Array.isArray(user.permissions)) return true; // legacy accounts keep scoped API visibility
  return user.permissions.includes("children.read");
}

/**
 * Parents of children returned by the permission-scoped children endpoint.
 * Uses parentPhone only (never a child's own phone) and deduplicates by phone.
 */
export function buildParentRecipients(children: ParentSource[]): Recipient[] {
  const seen = new Set<string>();
  const recipients: Recipient[] = [];
  for (const child of children) {
    const normalized = normalizeEgyptianPhone(child.parentPhone);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    const parentLabel = child.parentName?.trim() || child.name?.trim() || "ولي الأمر";
    recipients.push({
      id: `parent:${child.id}`,
      name: parentLabel,
      phone: String(child.parentPhone).trim(),
      normalizedPhone: normalized,
      group: "parents",
      subtitle: child.name ? `ولي أمر: ${child.name}` : child.class?.name ?? undefined,
    });
  }
  return recipients;
}

/** Servants are only offered as recipients to admins/priests. */
export function buildServantRecipients(
  servants: ServantSource[],
  user: RecipientUser | null | undefined,
): Recipient[] {
  if (!canPickServantRecipients(user)) return [];
  const seen = new Set<string>();
  const recipients: Recipient[] = [];
  for (const servant of servants) {
    const normalized = normalizeEgyptianPhone(servant.phone);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    recipients.push({
      id: `servant:${servant.id}`,
      name: servant.name?.trim() || "خادم",
      phone: String(servant.phone).trim(),
      normalizedPhone: normalized,
      group: "servants",
      subtitle: servant.role ?? undefined,
    });
  }
  return recipients;
}

/** Partially masks a phone number for display in recipient lists. */
export function maskPhone(raw: string | null | undefined): string {
  if (!raw) return "";
  const value = normalizeDigits(String(raw)).trim();
  if (!value) return "";
  if (value.length <= 4) return "•".repeat(value.length);
  const visibleStart = value.length >= 9 ? 4 : 2;
  const hidden = Math.max(0, value.length - visibleStart - 2);
  return `${value.slice(0, visibleStart)}${"•".repeat(hidden)}${value.slice(-2)}`;
}

export function buildManualRecipient(name: string, rawPhone: string): Recipient | null {
  const normalized = normalizeEgyptianPhone(rawPhone);
  if (!normalized) return null;
  return {
    id: "manual",
    name: name.trim() || "مستلم",
    phone: rawPhone.trim(),
    normalizedPhone: normalized,
    group: "manual",
  };
}
