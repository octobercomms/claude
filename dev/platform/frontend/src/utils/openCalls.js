// Reading an open-calls figure on a client's own screens.
//
// These exist so the client card and the client's Earned screen cannot disagree
// about when a deadline is tight. Two read-outs of the same number that colour
// it differently is worse than one read-out.

// The window inside which a deadline is worth colouring. Eight days, not seven:
// a deadline "next Friday" read on a Friday is seven days away, and a boundary
// that excludes the most common way a person says it would colour nothing in the
// week they actually need it.
export const TIGHT_DAYS = 8;

/** Whole days from today to a date, negative once it has passed. */
export function daysUntil(dateish, now = new Date()) {
  if (!dateish) return null;
  const then = new Date(dateish);
  if (Number.isNaN(then.getTime())) return null;
  // Both ends floored to local midnight, so "tomorrow" is 1 whether it is read
  // at nine in the morning or eleven at night.
  const a = new Date(then.getFullYear(), then.getMonth(), then.getDate());
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((a - b) / 86400000);
}

/** Whether a deadline is close enough to colour. */
export function deadlineIsTight(dateish, now = new Date()) {
  const d = daysUntil(dateish, now);
  return d !== null && d <= TIGHT_DAYS;
}

/**
 * `3` -> `3 days left`, `0` -> `today`, `-2` -> `closed`.
 *
 * Says "left" rather than giving a date when it is tight, because a date makes
 * the reader do the arithmetic and the arithmetic is the point.
 */
export function deadlineWord(dateish, now = new Date()) {
  const d = daysUntil(dateish, now);
  if (d === null) return '';
  if (d < 0) return 'closed';
  if (d === 0) return 'today';
  if (d === 1) return 'tomorrow';
  return `${d} days left`;
}
