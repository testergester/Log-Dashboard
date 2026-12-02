"use strict";

const timestepDays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function slotClock(minutes) {
  return String(Math.floor(minutes / 60)).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0");
}
function slotMinutes(clock) {
  const [hour, minute] = clock.split(":").map(Number);
  return hour * 60 + minute;
}
function slotShift(value, start) {
  if (/^(morning|afternoon)$/i.test(value)) return /^morning$/i.test(value) ? "Morning" : "Afternoon";
  return start >= "13:00" ? "Afternoon" : "Morning";
}
function bellTime(shift, period) {
  const start = (shift === "Morning" ? 480 : 780) + (period - 1) * 50;
  return {start: slotClock(start), end: slotClock(start + 45)};
}
function nearestPeriod(shift, start) {
  return Math.max(1, Math.round((slotMinutes(start) - (shift === "Morning" ? 480 : 780)) / 50) + 1);
}
function normalizeTimetableSlots(rawSlots) {
  const result = [];
  const clock = value => {
    const match = /^(\d|[01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || "").trim());
    return match ? match[1].padStart(2, "0") + ":" + match[2] : "";
  };
  for (const raw of rawSlots) {
    if (!raw || typeof raw !== "object") continue;
    const day = timestepDays.find(value => value.toLowerCase() === String(raw.day).slice(0, 3).toLowerCase());
    const classGroup = String(raw.classGroup || "").trim();
    const type = String(raw.type || "regular").toLowerCase();
    if (!day || !classGroup || /^(?:free|not working|day off|[-–—]+)$/i.test(classGroup) ||
        !["regular", "eca", "mc"].includes(type)) continue;
    const range = String(raw.timeRange || "").split(/\s*[-–—]\s*/);
    let start = clock(raw.startTime || range[0]), end = clock(raw.endTime || range[1]);
    if ((raw.startTime && !start) || (raw.endTime && !end)) continue;
    const shift = slotShift(raw.shift, start || end);
    const period = Number(raw.periodNumber || (start && nearestPeriod(shift, start)));
    if (!Number.isInteger(period) || period < 1 || period > 24) continue;
    if (!start) start = end ? slotClock(slotMinutes(end) - 45) : bellTime(shift, period).start;
    if (!end) end = slotClock(slotMinutes(start) + 45);
    if (!clock(start) || !clock(end) || start >= end) continue;
    if (result.some(slot => slot.day === day && ((slot.shift === shift && slot.periodNumber === period) ||
        (slot.startTime < end && start < slot.endTime)))) continue;
    result.push({day, shift, periodNumber:period, startTime:start, endTime:end, timeRange:start + "–" + end,
      type, classGroup, grade:Number(raw.grade) || null, hours:Number(raw.hours) > 0 ? Number(raw.hours) : 1});
  }
  return result.sort((a,b) => timestepDays.indexOf(a.day) - timestepDays.indexOf(b.day) || a.startTime.localeCompare(b.startTime));
}

// Fill gaps before the latest class. Exceptional bells retain their exact time.
function timetablePeriods(weekly, visible) {
  const periods = new Map();
  function add(shift, start, end, number) {
    periods.set([shift, start, end].join("|"), {shift, start, end, number});
  }
  for (let number = 1; number <= 6; number++) {
    const {start,end} = bellTime("Morning", number);
    add("Morning",start,end,number);
  }
  const afternoon = weekly.concat(visible).filter(item => slotShift(item.shift,item.start) === "Afternoon");
  const cutoff = afternoon.reduce((last,item) => item.end > last ? item.end : last, "");
  for (let number = 1; number <= 14; number++) {
    const {start,end} = bellTime("Afternoon",number);
    if (start >= cutoff) break;
    const clippedEnd = end < cutoff ? end : cutoff;
    if (!afternoon.some(item => item.start < clippedEnd && start < item.end)) add("Afternoon",start,clippedEnd,number);
  }
  for (const item of visible.concat(afternoon)) {
    const shift = slotShift(item.shift,item.start);
    const key = [shift,item.start,item.end].join("|");
    if (!periods.has(key)) add(shift,item.start,item.end,item.periodNumber || nearestPeriod(shift,item.start));
  }
  return [...periods.values()].sort((a,b) => (a.shift !== b.shift ? (a.shift === "Morning" ? -1 : 1) :
    a.start.localeCompare(b.start) || a.end.localeCompare(b.end)));
}
