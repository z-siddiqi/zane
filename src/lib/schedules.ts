import type { Schedule, ScheduleView } from "../../shared/schedules";
import { socket } from "./socket.svelte";

export { describeRepeat, whenLabel, WEEKDAYS, type Repeat, type Schedule, type ScheduleView, type Weekday } from "../../shared/schedules";

/** An agent's schedules, kept on the Mac in its grants file. */
export const schedules = {
  list: (path: string) => socket.request<{ schedules: ScheduleView[] }>("zane.schedules.list", { path }).then((r) => r.schedules),
  /** Adds a schedule, or replaces the one with its id. */
  save: (path: string, schedule: Omit<Schedule, "id"> & { id?: string }) => socket.request("zane.schedules.save", { path, schedule }),
  remove: (path: string, id: string) => socket.request("zane.schedules.delete", { path, id }),
  run: (path: string, id: string) => socket.request("zane.schedules.run", { path, id }),
};
