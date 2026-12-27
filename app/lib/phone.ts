/**
 * Phone numbers, shared by the browser and the server.
 *
 * Egyptian numbers stay in the local `01xxxxxxxxx` form that existing accounts
 * already use; every other country is stored as E.164 (`+<code><number>`).
 */
export interface PhoneCountry {
  iso: string;
  dial: string;
  ar: string;
  en: string;
}

export const PHONE_COUNTRIES: readonly PhoneCountry[] = [
  { iso: "EG", dial: "20", ar: "مصر", en: "Egypt" },
  { iso: "AU", dial: "61", ar: "أستراليا", en: "Australia" },
  { iso: "US", dial: "1", ar: "أمريكا", en: "United States" },
  { iso: "CA", dial: "1", ar: "كندا", en: "Canada" },
  { iso: "GB", dial: "44", ar: "المملكة المتحدة", en: "United Kingdom" },
  { iso: "DE", dial: "49", ar: "ألمانيا", en: "Germany" },
  { iso: "FR", dial: "33", ar: "فرنسا", en: "France" },
  { iso: "IT", dial: "39", ar: "إيطاليا", en: "Italy" },
  { iso: "NL", dial: "31", ar: "هولندا", en: "Netherlands" },
  { iso: "AT", dial: "43", ar: "النمسا", en: "Austria" },
  { iso: "CH", dial: "41", ar: "سويسرا", en: "Switzerland" },
  { iso: "SE", dial: "46", ar: "السويد", en: "Sweden" },
  { iso: "GR", dial: "30", ar: "اليونان", en: "Greece" },
  { iso: "NZ", dial: "64", ar: "نيوزيلندا", en: "New Zealand" },
  { iso: "AE", dial: "971", ar: "الإمارات", en: "United Arab Emirates" },
  { iso: "SA", dial: "966", ar: "السعودية", en: "Saudi Arabia" },
  { iso: "KW", dial: "965", ar: "الكويت", en: "Kuwait" },
  { iso: "QA", dial: "974", ar: "قطر", en: "Qatar" },
  { iso: "BH", dial: "973", ar: "البحرين", en: "Bahrain" },
  { iso: "OM", dial: "968", ar: "عُمان", en: "Oman" },
  { iso: "JO", dial: "962", ar: "الأردن", en: "Jordan" },
  { iso: "LB", dial: "961", ar: "لبنان", en: "Lebanon" },
  { iso: "IQ", dial: "964", ar: "العراق", en: "Iraq" },
  { iso: "SD", dial: "249", ar: "السودان", en: "Sudan" },
  { iso: "SS", dial: "211", ar: "جنوب السودان", en: "South Sudan" },
  { iso: "LY", dial: "218", ar: "ليبيا", en: "Libya" },
  { iso: "ET", dial: "251", ar: "إثيوبيا", en: "Ethiopia" },
  { iso: "KE", dial: "254", ar: "كينيا", en: "Kenya" },
  { iso: "ZA", dial: "27", ar: "جنوب أفريقيا", en: "South Africa" },
  { iso: "BR", dial: "55", ar: "البرازيل", en: "Brazil" },
];

const EGYPT_MOBILE = /^01[0-9]{9}$/;

function toAsciiDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, (digit) => {
    const code = digit.charCodeAt(0);
    return String(code - (code >= 0x06f0 ? 0x06f0 : 0x0660));
  });
}

function fromInternational(digits: string): string | null {
  if (!/^[1-9][0-9]{7,14}$/.test(digits)) return null;
  if (digits.startsWith("20")) {
    const local = `0${digits.slice(2).replace(/^0/, "")}`;
    if (EGYPT_MOBILE.test(local)) return local;
    return null;
  }
  return `+${digits}`;
}

/** Canonical stored form of a number, or null when it cannot be a phone number. */
export function normalizePhone(input: unknown, iso = "EG"): string | null {
  const value = toAsciiDigits(String(input ?? "")).replace(/[\s().\-\u200e\u200f]/g, "");
  if (value.startsWith("+")) return fromInternational(value.slice(1));
  if (value.startsWith("00")) return fromInternational(value.slice(2));
  if (!/^[0-9]+$/.test(value)) return null;

  const country = PHONE_COUNTRIES.find((entry) => entry.iso === iso);
  if (!country) return null;
  if (country.iso === "EG") {
    const local = value.startsWith("0") ? value : `0${value}`;
    return EGYPT_MOBILE.test(local) ? local : null;
  }
  // Italy keeps the leading zero as part of the number; elsewhere it is a
  // domestic dialling prefix that disappears after the country code.
  const national = country.iso === "IT" ? value : value.replace(/^0/, "");
  if (national.length < 6) return null;
  return fromInternational(`${country.dial}${national}`);
}

export function samePhone(a: unknown, b: unknown): boolean {
  const left = normalizePhone(a) ?? String(a ?? "").trim();
  const right = normalizePhone(b) ?? String(b ?? "").trim();
  return left !== "" && left === right;
}
