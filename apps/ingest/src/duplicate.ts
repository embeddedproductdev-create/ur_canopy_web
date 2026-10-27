export const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000;

export function isDuplicateWithinWindow(
  firstSeenAt: Date,
  receivedAt: Date,
): boolean {
  const age = receivedAt.getTime() - firstSeenAt.getTime();
  return age >= 0 && age <= DUPLICATE_WINDOW_MS;
}
