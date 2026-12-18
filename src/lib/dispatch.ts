/**
 * PART 2 - implement this.
 *
 * Return the UK calendar date ("YYYY-MM-DD") on which an order that our
 * prescriber approved at `approvedAt` will be dispatched by the pharmacy.
 *
 * Rules:
 *  - The pharmacy dispatches Monday to Friday only.
 *  - Orders approved BEFORE 12:00 (midday) UK time on a dispatch day go out
 *    the same day. At 12:00 or later, they go out on the next dispatch day.
 *  - `closures` lists extra closed dates ("YYYY-MM-DD", UK dates), e.g. bank
 *    holidays and Christmas. A closed date is never a dispatch day.
 *  - "UK time" means Europe/London, so remember GMT in winter and BST
 *    (GMT+1) in summer. The server itself runs in UTC.
 *
 * You may not add new npm dependencies for this part.
 */

/** Dispatch cut-off, in UK local time (hours, 24h clock). */
const CUTOFF_HOUR = 12;
/** Safety net: never search more than a year ahead for an open day. */
const MAX_DAYS_AHEAD = 366;

// Built once: creating Intl formatters is relatively expensive.
// Node ships full ICU, so it knows the Europe/London GMT/BST rules; we don't
// hard-code the "last Sunday of March/October" rule ourselves.
const ukClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23", // 00-23, never "24" at midnight
});

export function nextDispatchDate(
  approvedAt: Date,
  closures: string[] = [],
): string {
  if (Number.isNaN(approvedAt.getTime())) {
    throw new Error("approvedAt is not a valid date");
  }

  // 1. Convert the instant to the UK calendar date and hour. Only the hour
  //    matters for the cut-off: 11:59:59.999 is before midday, 12:00:00 is not.
  const parts = Object.fromEntries(
    ukClock.formatToParts(approvedAt).map((p) => [p.type, p.value]),
  );
  // 2. From here on we work with a plain calendar date, not an instant. It's
  //    held as a UTC-midnight Date purely so we can add days and read the
  //    weekday without the server's (or any) time zone getting involved.
  const day = new Date(
    Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)),
  );

  // 3. At or after the cut-off, today is no longer possible.
  if (Number(parts.hour) >= CUTOFF_HOUR) day.setUTCDate(day.getUTCDate() + 1);

  // 4. Walk forward to the first weekday that isn't a closure.
  const closed = new Set(closures);
  for (let i = 0; i <= MAX_DAYS_AHEAD; i++) {
    const iso = day.toISOString().slice(0, 10);
    const weekday = day.getUTCDay(); // 0 = Sunday, 6 = Saturday
    if (weekday !== 0 && weekday !== 6 && !closed.has(iso)) return iso;
    day.setUTCDate(day.getUTCDate() + 1);
  }
  throw new Error(`No dispatch day within ${MAX_DAYS_AHEAD} days`);
}
