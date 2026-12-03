export function progressRingColor(value: number | null): string {
  if (value === null || Number.isNaN(value)) return 'var(--mute)';
  if (value >= 80) return 'var(--ok)';
  if (value >= 50) return 'var(--warn)';
  return 'var(--danger)';
}
