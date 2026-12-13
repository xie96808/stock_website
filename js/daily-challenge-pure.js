/**
 * Whether the homepage 今日挑战 pill should stay hidden.
 * An in-progress game still shows the entry so it can be continued.
 * A used chance (settled, late, abandoned, expired, or remainingChance 0) hides it.
 * Logged-out / not-ready payloads do not hide the entry.
 */
export function dailyHomeEntryHidden(status) {
  if (!status || status.ready === false) return false;
  if (status.activeGame) return false;
  if (status.remainingChance === 0) return true;
  const st = status.attempt && status.attempt.status;
  return st === "settled" || st === "settle_late" || st === "abandoned" || st === "expired";
}
