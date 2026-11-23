/**
 * "just now", "5 min ago", "3 h ago", "2 d ago" for an ISO time, or null when the time is missing
 * or not a valid date. Times slightly in the future (clock skew between devices) read as "just now".
 */
export function relativeTimeLabel(iso: string | null, nowMs: number): string | null {
  if (iso === null) return null;
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return null;
  const seconds = Math.floor((nowMs - then) / 1000);
  if (seconds < 90) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}
