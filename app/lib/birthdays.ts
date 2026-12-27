/** `MM-DD` keys for `days` days starting at `today` (`YYYY-MM-DD`). */
export function upcomingBirthdayKeys(today: string, days = 7): string[] {
  const start = Date.parse(`${today}T00:00:00Z`);
  const keys: string[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    const date = new Date(start + offset * 86_400_000).toISOString().slice(0, 10);
    const key = date.slice(5);
    keys.push(key);
    // Children born on 29 February are remembered on 28 February in other years.
    const year = Number(date.slice(0, 4));
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    if (key === "02-28" && !leap) keys.push("02-29");
  }
  return keys;
}
