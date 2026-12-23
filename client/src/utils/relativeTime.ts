const units: [Intl.RelativeTimeFormatUnit, number][] = [
  ['day', 24 * 60 * 60 * 1000],
  ['hour', 60 * 60 * 1000],
  ['minute', 60 * 1000],
];

const format = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

/** How long ago a time was, in its largest whole unit, e.g. "3 hours ago", or "just now" */
export function timeAgo(time: string, now = Date.now()): string {
  const elapsed = now - Date.parse(time);
  for (const [unit, length] of units) {
    if (elapsed >= length) return format.format(-Math.floor(elapsed / length), unit);
  }
  return 'just now';
}
