import { describe, expect, test } from "bun:test";

import { describeRepeat, nextRun, parseRepeat, whenLabel } from "../shared/schedules";

// Friday 12 December 2025, 14:30 local.
const FRI = new Date(2025, 11, 12, 14, 30);
const at = (day: number, hours: number, minutes = 0) => new Date(2025, 11, day, hours, minutes);

describe("schedules", () => {
  test("daily runs tomorrow once today's time has passed", () => {
    expect(nextRun({ type: "daily", time: "03:00" }, FRI)).toEqual(at(13, 3));
    expect(nextRun({ type: "daily", time: "15:00" }, FRI)).toEqual(at(12, 15));
  });

  test("a run exactly at its time counts as done", () => {
    expect(nextRun({ type: "daily", time: "14:30" }, FRI)).toEqual(at(13, 14, 30));
  });

  test("weekdays skip the weekend", () => {
    expect(nextRun({ type: "weekdays", time: "09:00" }, FRI)).toEqual(at(15, 9));
  });

  test("weekly runs on the next picked day", () => {
    expect(nextRun({ type: "weekly", days: ["MO", "TH"], time: "09:00" }, FRI)).toEqual(at(15, 9));
    expect(nextRun({ type: "weekly", days: ["FR"], time: "09:00" }, FRI)).toEqual(at(19, 9));
  });

  test("hourly counts from midnight", () => {
    expect(nextRun({ type: "hourly", intervalHours: 4 }, FRI)).toEqual(at(12, 16));
    expect(nextRun({ type: "hourly", intervalHours: 4, days: ["MO"] }, FRI)).toEqual(at(15, 0));
  });

  test("bad repeats are refused", () => {
    expect(parseRepeat({ type: "daily", time: "25:00" })).toBeNull();
    expect(parseRepeat({ type: "weekly", days: [], time: "09:00" })).toBeNull();
    expect(parseRepeat({ type: "hourly", intervalHours: 0 })).toBeNull();
    expect(parseRepeat({ type: "weekly", days: ["TH", "XX", "MO"], time: "09:00" })).toEqual({ type: "weekly", days: ["MO", "TH"], time: "09:00" });
  });

  test("repeats read as plain words", () => {
    expect(describeRepeat({ type: "daily", time: "03:00" })).toBe("Every day at 03:00");
    expect(describeRepeat({ type: "weekly", days: ["MO", "TH"], time: "09:00" })).toBe("Mon, Thu at 09:00");
    expect(describeRepeat({ type: "hourly", intervalHours: 1 })).toBe("Every hour");
  });

  test("next runs say today or tomorrow", () => {
    expect(whenLabel(at(12, 15).getTime(), FRI)).toBe("today at 15:00");
    expect(whenLabel(at(13, 3).getTime(), FRI)).toBe("tomorrow at 03:00");
  });
});
