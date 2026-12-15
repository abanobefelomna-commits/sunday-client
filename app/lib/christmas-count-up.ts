const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const EASTERN_ARABIC_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const LATIN_DIGITS = "0123456789";

const COUNT_UP_TOKEN_PATTERN = /[0-9٠-٩۰-۹]+(?:[٬,٫.][0-9٠-٩۰-۹]+)*/;
const COUNT_UP_TOKEN_GLOBAL = /[0-9٠-٩۰-۹]+(?:[٬,٫.][0-9٠-٩۰-۹]+)*/g;

type DigitStyle = "latin" | "arabic" | "persian";

function detectDigitStyle(token: string): DigitStyle {
  for (const char of token) {
    if (ARABIC_INDIC_DIGITS.includes(char)) return "arabic";
    if (EASTERN_ARABIC_DIGITS.includes(char)) return "persian";
  }
  return "latin";
}

function toLatinNumerals(token: string): string {
  let output = "";
  for (const char of token) {
    const arabicIndex = ARABIC_INDIC_DIGITS.indexOf(char);
    if (arabicIndex >= 0) {
      output += LATIN_DIGITS[arabicIndex];
      continue;
    }
    const persianIndex = EASTERN_ARABIC_DIGITS.indexOf(char);
    if (persianIndex >= 0) {
      output += LATIN_DIGITS[persianIndex];
      continue;
    }
    output += char;
  }
  return output;
}

function localizeDigits(value: string, style: DigitStyle): string {
  if (style === "latin") return value;
  const digits = style === "arabic" ? ARABIC_INDIC_DIGITS : EASTERN_ARABIC_DIGITS;
  return value.replace(/[0-9]/g, (digit) => digits[Number(digit)]);
}

export function hasCountUpNumbers(text: string): boolean {
  return COUNT_UP_TOKEN_PATTERN.test(text);
}

export function formatCountUpToken(token: string, progress: number): string {
  const clamped = Math.max(0, Math.min(1, progress));
  const style = detectDigitStyle(token);
  const groupSeparator = token.includes("٬") ? "٬" : ",";
  const usesGrouping = /[٬,]/.test(token);
  const decimalSeparator = token.includes("٫") ? "٫" : ".";
  const decimalIndex = token.search(/[٫.]/);
  const decimalPlaces = decimalIndex >= 0 ? token.length - decimalIndex - 1 : 0;
  const numericText = toLatinNumerals(token)
    .replace(/[٬,]/g, "")
    .replace("٫", ".");
  const target = Number(numericText);
  if (!Number.isFinite(target)) return token;

  const current = target * clamped;
  const fixed = decimalPlaces > 0 ? current.toFixed(decimalPlaces) : String(Math.round(current));
  const [rawInteger, fraction = ""] = fixed.split(".");
  const integer = usesGrouping
    ? rawInteger.replace(/\B(?=(\d{3})+(?!\d))/g, groupSeparator)
    : rawInteger;
  const localizedInteger = localizeDigits(integer, style);
  const localizedFraction = localizeDigits(fraction, style);
  return decimalPlaces > 0
    ? `${localizedInteger}${decimalSeparator}${localizedFraction}`
    : localizedInteger;
}

export function formatCountUpText(text: string, progress: number): string {
  if (progress >= 1) return text;
  return text.replace(COUNT_UP_TOKEN_GLOBAL, (token) =>
    formatCountUpToken(token, progress),
  );
}
