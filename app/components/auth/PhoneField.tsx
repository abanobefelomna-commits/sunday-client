"use client";

import { PHONE_COUNTRIES } from "../../lib/phone";

/** Country-code picker plus number, for members anywhere in the world. */
export function PhoneField({
  id,
  country,
  onCountryChange,
  value,
  onValueChange,
  label,
  countryLabel,
  locale,
  disabled,
}: {
  id: string;
  country: string;
  onCountryChange: (iso: string) => void;
  value: string;
  onValueChange: (value: string) => void;
  label: string;
  countryLabel: string;
  locale: string;
  disabled?: boolean;
}) {
  const fieldClass =
    "min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900 focus:outline-2 focus:outline-offset-1 focus:outline-indigo-600 disabled:opacity-60 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100";
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-bold text-slate-700 dark:text-slate-200">
        {label}
      </label>
      <div className="flex gap-2" dir="ltr">
        <select
          aria-label={countryLabel}
          value={country}
          onChange={(event) => onCountryChange(event.target.value)}
          disabled={disabled}
          className={`${fieldClass} w-36 shrink-0`}
        >
          {PHONE_COUNTRIES.map((entry) => (
            <option key={entry.iso} value={entry.iso}>
              {`+${entry.dial} ${locale === "en" ? entry.en : entry.ar}`}
            </option>
          ))}
        </select>
        <input
          id={id}
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          required
          dir="ltr"
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
          disabled={disabled}
          placeholder={country === "EG" ? "01xxxxxxxxx" : undefined}
          className={`${fieldClass} w-full min-w-0`}
        />
      </div>
    </div>
  );
}
