// Scheduled tasks: the schedules in an agent's grants file, and when each one runs next. The repeat shapes
// follow Codex's own ScheduledTaskSchedule, so a schedule reads the same in both.

export type Weekday = "MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU";

/** Times are "HH:MM" on the Mac's clock. */
export type Repeat =
  | { type: "hourly"; intervalHours: number; days?: Weekday[] }
  | { type: "daily"; time: string }
  | { type: "weekdays"; time: string }
  | { type: "weekly"; days: Weekday[]; time: string };

/** One schedule in `<agent>.json`. */
export interface Schedule {
  id: string;
  name: string;
  prompt: string;
  repeat: Repeat;
  paused?: boolean;
  /** Shell command run first; anything but exit 0 skips the run. Set in the file only, never from the phone. */
  check?: string;
}

export interface ScheduleView extends Schedule {
  /** Unix ms; null while paused. */
  nextRunAt: number | null;
  /** Task ids of recent runs, newest first. */
  runs: string[];
}

export const WEEKDAYS: Weekday[] = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
const DAY_NAMES: Record<Weekday, string> = { MO: "Mon", TU: "Tue", WE: "Wed", TH: "Thu", FR: "Fri", SA: "Sat", SU: "Sun" };
/** Date.getDay() order. */
const BY_INDEX: Weekday[] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** A repeat from untrusted JSON, or null if it isn't one. */
export function parseRepeat(raw: unknown): Repeat | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const time = typeof r.time === "string" && TIME.test(r.time) ? r.time : null;
  const days = Array.isArray(r.days) ? WEEKDAYS.filter((day) => (r.days as unknown[]).includes(day)) : [];
  switch (r.type) {
    case "hourly": {
      const intervalHours = Math.round(Number(r.intervalHours));
      if (!(intervalHours >= 1 && intervalHours <= 24)) return null;
      return { type: "hourly", intervalHours, ...(days.length ? { days } : {}) };
    }
    case "daily":
    case "weekdays":
      return time ? { type: r.type, time } : null;
    case "weekly":
      return time && days.length ? { type: "weekly", days, time } : null;
    default:
      return null;
  }
}

/** The first run strictly after `after`, or null if the repeat never runs. */
export function nextRun(repeat: Repeat, after: Date): Date | null {
  const minutes = repeat.type === "hourly"
    ? Array.from({ length: Math.ceil(24 / repeat.intervalHours) }, (_, i) => i * repeat.intervalHours * 60)
    : [toMinutes(repeat.time)];
  const days = repeat.type === "weekdays" ? WEEKDAYS.slice(0, 5) : repeat.type === "daily" ? WEEKDAYS : repeat.days?.length ? repeat.days : WEEKDAYS;
  for (let offset = 0; offset <= 7; offset++) {
    const day = new Date(after.getFullYear(), after.getMonth(), after.getDate() + offset);
    if (!days.includes(BY_INDEX[day.getDay()])) continue;
    for (const minute of minutes) {
      const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minute);
      if (at > after) return at;
    }
  }
  return null;
}

/** "Every day at 03:00", "Every 4 hours on Mon, Tue". */
export function describeRepeat(repeat: Repeat): string {
  const on = (days: Weekday[]) => days.map((day) => DAY_NAMES[day]).join(", ");
  switch (repeat.type) {
    case "hourly": {
      const every = repeat.intervalHours === 1 ? "Every hour" : `Every ${repeat.intervalHours} hours`;
      return repeat.days?.length && repeat.days.length < 7 ? `${every} on ${on(repeat.days)}` : every;
    }
    case "daily":
      return `Every day at ${repeat.time}`;
    case "weekdays":
      return `Weekdays at ${repeat.time}`;
    case "weekly":
      return `${on(repeat.days)} at ${repeat.time}`;
  }
}

/** "today at 03:00", "tomorrow at 03:00", "Mon at 09:00", and "15 Dec at 09:00" a week or more away. */
export function whenLabel(at: number, now = new Date()): string {
  const date = new Date(at);
  const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  const days = Math.round((startOfDay(date) - startOfDay(now)) / 86_400_000);
  const day = days <= 0 ? "today" : days === 1 ? "tomorrow"
    : date.toLocaleDateString(undefined, days < 7 ? { weekday: "short" } : { day: "numeric", month: "short" });
  return `${day} at ${time}`;
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function toMinutes(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}
