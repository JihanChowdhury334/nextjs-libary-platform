/**
 * Every venue is in one city, so events are entered and shown in its local time
 * whatever the visitor's or the server's own time zone is.
 */
export const TIME_ZONE = "America/Toronto";

const wallClock = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

/** "2027-03-14T19:30", the format of <input type="datetime-local">. */
export function toLocalInput(instant: Date): string {
  const part = Object.fromEntries(wallClock.formatToParts(instant).map((p) => [p.type, p.value]));
  return `${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}`;
}

/**
 * The instant a local wall-clock time refers to. Null when the text is not a
 * date, or names a time that the clocks skip in spring. The hour that repeats in
 * autumn means its first pass.
 */
export function fromLocalInput(text: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text)) return null;
  const asUtc = Date.parse(`${text}:00Z`);
  if (Number.isNaN(asUtc)) return null;
  // Toronto is four hours behind UTC in summer and five in winter.
  for (const hours of [4, 5]) {
    const candidate = new Date(asUtc + hours * 60 * 60 * 1000);
    if (toLocalInput(candidate) === text) return candidate;
  }
  return null;
}

type Instant = Date | string;

const format = (options: Intl.DateTimeFormatOptions) => {
  const formatter = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, ...options });
  return (instant: Instant) => formatter.format(new Date(instant));
};

/** "Sunday, March 14, 2027" */
export const longDate = format({ weekday: "long", month: "long", day: "numeric", year: "numeric" });
/** "7:30 p.m." */
export const clock = format({ hour: "numeric", minute: "2-digit" });
/** "Sun, Mar 14, 7:30 p.m." */
export const shortDateTime = format({
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
export const monthShort = format({ month: "short" });
export const dayOfMonth = format({ day: "numeric" });
export const weekdayShort = format({ weekday: "short" });
