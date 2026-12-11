"use strict";

// Paste your deployed /exec URL here to preconfigure the site. The Settings
// button also lets you enter it in the browser without editing this file.
const CONFIGURED_ENDPOINT = "https://script.google.com/macros/s/AKfycbzzpBeitHNCriLtUU68x_CiFw8pAJ_iWopODGpuhBEnyEnoDyfvVcpbhrnWoOWr-CKD/exec";
const ENDPOINT_STORAGE_KEY = "teaching-dashboard-endpoint";
const SESSION_STORAGE_KEY = "teaching-dashboard-session";
const TZ = "Asia/Tashkent";
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const STANDARD_LESSON_STATUSES = ["Done", "Skipped", "Late", "Cancelled"];
const STANDARD_LESSON_TYPES = ["Lesson", "Quiz", "Exam"];
const ATTENDANCE_OPTIONS = [["present", "Present"], ["absent", "Absent"], ["late", "Late"], ["excused", "Excused"]];
const LESSON_DETAIL_FIELDS = ["unit", "lessonTitle", "nextClassNotes"];
const attends = status => status === "present" || status === "late";
const attendanceLabel = status => ATTENDANCE_OPTIONS.find(([value]) => value === status)?.[1] || status;
const $ = (selector) => document.querySelector(selector);
const state = {
  endpoint: localStorage.getItem(ENDPOINT_STORAGE_KEY) || CONFIGURED_ENDPOINT || "",
  token: localStorage.getItem(SESSION_STORAGE_KEY) || "",
  classes: [],
  logs: [],
  students: [],
  archivedStudents: [],
  enrollments: [],
  checklists: [],
  archivedMeetings: [],
  archivedLessonNotes: null,
  archivedLessonNotesError: "",
  mprArchiveEvidence: null,
  studentRecords: [],
  studentsReady: false,
  meetingScheduleReady: false,
  studentArchiveReady: false,
  extendedAttendanceReady: false,
  lessonDetailsReady: false,
  rosterAudit: null,
  rosterAuditBusy: false,
  selectedDate: todayInTashkent(),
  selectedClassId: "",
  selectedStart: "",
  selectedStudentId: "",
  view: "day",
  groupFilter: "",
  savingAll: false,
  drafts: new Map(),
  checklistDrafts: new Map(),
  savingLessonKey: "",
  savingChecklistKey: "",
  pending: false,
  attendanceHistory: [],
  attendanceHistoryIndex: 0
};

function todayInTashkent() {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(new Date());
  const value = name => parts.find(part => part.type === name).value;
  return value("year") + "-" + value("month") + "-" + value("day");
}

function dateAtUTC(date) {
  return new Date(date + "T12:00:00Z");
}

function addDays(date, count) {
  const value = dateAtUTC(date);
  value.setUTCDate(value.getUTCDate() + count);
  return value.toISOString().slice(0, 10);
}

function weekday(date) {
  return (dateAtUTC(date).getUTCDay() + 6) % 7 + 1;
}

function mondayOf(date) {
  return addDays(date, 1 - weekday(date));
}

function formatDate(date, options) {
  return new Intl.DateTimeFormat("en", {timeZone: "UTC", ...options}).format(dateAtUTC(date));
}

function timeNowInTashkent() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date());
  return Number(parts.find(part => part.type === "hour").value) * 60 +
    Number(parts.find(part => part.type === "minute").value);
}

function minutes(time) {
  const [hour, minute] = String(time).split(":").map(Number);
  return hour * 60 + minute;
}

function canonicalTime(value) {
  const match = String(value || "").trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i);
  if (!match) return String(value || "").trim();
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const meridiem = String(match[3] || "").toUpperCase();
  if (minute > 59 || (!meridiem && hour > 23) || (meridiem && (hour < 1 || hour > 12))) return String(value || "").trim();
  if (meridiem) hour = hour % 12 + (meridiem === "PM" ? 12 : 0);
  return String(hour).padStart(2, "0") + ":" + String(minute).padStart(2, "0");
}

function validEndpoint(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "script.google.com" &&
      /^\/macros\/s\/[^/]+\/exec$/.test(url.pathname) && !url.search && !url.hash;
  } catch {
    return false;
  }
}

function setNotice(message, error = false) {
  if (message && typeof window !== "undefined") window.CrashLog?.step("notice", {level: error ? "error" : "info"});
  const notice = $("#global-notice");
  notice.textContent = message;
  notice.classList.toggle("error", error);
  notice.hidden = !message;
}

function setAccessError(message) {
  if (message && typeof window !== "undefined") window.CrashLog?.step("access-notice", {level: "error"});
  const error = $("#access-error");
  error.textContent = message;
  error.hidden = !message;
}

function updateAccess() {
  const connected = Boolean(state.endpoint);
  const signedIn = Boolean(state.token);
  $("#change-connection-button").disabled = signedIn;
  $("#access-panel").hidden = signedIn;
  $("#workspace").hidden = !signedIn;
  $("#endpoint-form").hidden = connected;
  $("#login-form").hidden = !connected || signedIn;
  $("#sign-out-button").hidden = !signedIn;
  const archiveButton = $("#archive-open");
  if (archiveButton) archiveButton.hidden = !signedIn;
  globalThis.DashboardArchive?.syncRoute();
  $("#add-class-button").disabled = !signedIn;
  $("#connection-state").textContent = signedIn ? "Connected" : connected ? "Sign in required" : "Not connected";
  $("#access-title").textContent = connected ? "Welcome back" : "Connect your teaching records";
  $("#access-description").textContent = connected
    ? "Sign in to see your timetable and keep your lesson records."
    : "Add the web app URL from your Apps Script deployment. It stays on this device.";
}

async function request(action, fields = {}) {
  const requestId = crypto.randomUUID();
  const started = Date.now();
  const logger = typeof window !== "undefined" ? window.CrashLog : null;
  logger?.step("request-start", {action, requestId});
  try {
    const data = await sendRequest(action, fields, requestId);
    logger?.step("request-success", {action, requestId, durationMs: Date.now() - started});
    return data;
  } catch (error) {
    logger?.record(error, {kind: "request", action, requestId, durationMs: Date.now() - started});
    throw error;
  }
}

async function sendRequest(action, fields, requestId) {
  if (!state.endpoint) throw new Error("Add your Apps Script URL first.");
  const body = JSON.stringify({action, ...fields, requestId});
  // Apps Script checks the serialized request length before parsing it.
  if (body.length > 50000 && (action === "archiveNotePreview" || action === "archiveNoteCommit")) {
    throw new Error("This note assignment is too large. Shorten the date range or select fewer notes.");
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ["archiveCommit", "extractTimetable", "replaceTimetable", "restorePreview", "restoreCommit"].includes(action) ? 180000 : 30000);
  let response;
  try {
    response = await fetch(state.endpoint, {
      method: "POST",
      headers: {"Content-Type": "text/plain;charset=utf-8"},
      body,
      redirect: "follow",
      cache: "no-store",
      signal: controller.signal
    });
  } catch (error) {
    throw new Error(error.name === "AbortError"
      ? "The request timed out. Try again."
      : "Could not reach Apps Script. Check the web app URL and deployment access.", {cause: error});
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok || response.type === "opaque") {
    throw new Error("Apps Script returned an unreadable response. Check the web app deployment.");
  }
  let result;
  try {
    result = await response.json();
  } catch (error) {
    throw new Error("Apps Script did not return JSON. Check the web app URL and deployment.", {cause: error});
  }
  if (result.requestId !== requestId) throw new Error("Apps Script returned a mismatched response.");
  if (!result.ok) {
    const message = result.error || "The request failed.";
    if (["saveLog", "saveChecklist", "saveMpr"].includes(action) && /was archived/.test(message)) {
      globalThis.DashboardArchive?.open();
    }
    throw new Error(message);
  }
  return result.data;
}

function isSessionError(error) {
  return /session expired/i.test(error.message);
}

function clearSession() {
  globalThis.MprDesk?.reset();
  globalThis.DashboardArchive?.reset();
  state.archivedMeetings = [];
  state.archivedLessonNotes = null;
  state.archivedLessonNotesError = "";
  state.mprArchiveEvidence = null;
  state.token = "";
  localStorage.removeItem(SESSION_STORAGE_KEY);
}

function handleError(error, target = "global") {
  if (isSessionError(error)) {
    clearSession();
    state.classes = [];
    state.logs = [];
    state.students = [];
    state.archivedStudents = [];
    state.enrollments = [];
    state.checklists = [];
    state.studentRecords = [];
    state.studentsReady = false;
    state.meetingScheduleReady = false;
    state.studentArchiveReady = false;
    state.rosterAudit = null;
    updateAccess();
    setAccessError("Your session expired. Please sign in again.");
    return;
  }
  if (target === "access") setAccessError(error.message);
  else setNotice(error.message, true);
}

async function loadData(shouldApply = () => true) {
  const data = await request("load", {token: state.token, includeMpr: true, includeArchivedLessonNotes: true});
  if (shouldApply()) applyDashboardData(data, true);
}

function applyDashboardData(data, includeMpr = false) {
  if (!Array.isArray(data.classes) || !Array.isArray(data.logs)) throw new Error("The spreadsheet returned unexpected data.");
  const studentKeys = ["students", "enrollments", "checklists", "studentRecords"];
  const hasStudentData = studentKeys.every(key => Array.isArray(data[key]));
  if (!hasStudentData && studentKeys.some(key => data[key] !== undefined)) {
    throw new Error("Student records are incomplete. Run setupDashboard and redeploy Apps Script.");
  }
  if (includeMpr) {
    state.archivedLessonNotes = Array.isArray(data.archivedLessonNotes) ? data.archivedLessonNotes : null;
    state.archivedLessonNotesError = data.archivedLessonNotesError || "";
    state.mprArchiveEvidence = data.mprArchiveEvidence || null;
    globalThis.MprDesk?.load(data.mprRecords, data.mprError);
  }
  if (Array.isArray(data.archivedMeetings)) state.archivedMeetings = data.archivedMeetings;
  state.classes = data.classes.map(item => ({...item, start: canonicalTime(item.start), end: canonicalTime(item.end),
    meetings: (item.meetings || [{weekday: item.weekday, start: item.start, end: item.end, room: item.room}])
      .map(meeting => ({...meeting, start: canonicalTime(meeting.start), end: canonicalTime(meeting.end)}))}));
  state.logs = data.logs.map(item => ({...item, start: canonicalTime(item.start), end: canonicalTime(item.end)}));
  state.students = hasStudentData ? data.students : [];
  state.archivedStudents = hasStudentData && Array.isArray(data.archivedStudents) ? data.archivedStudents : [];
  state.enrollments = hasStudentData ? data.enrollments : [];
  state.checklists = hasStudentData ? data.checklists : [];
  state.studentRecords = hasStudentData ? data.studentRecords : [];
  if (hasStudentData && Array.isArray(data.studentIdLinks) && data.studentIdLinks.length) {
    const links = new Map(data.studentIdLinks);
    state.checklistDrafts.forEach((records, key) => {
      if (!records.some(record => links.has(record.studentId))) return;
      const unique = new Map(records.map(record => {
        const studentId = links.get(record.studentId) || record.studentId;
        return [studentId, {...record, studentId}];
      }));
      state.checklistDrafts.set(key, [...unique.values()]);
    });
  }
  state.studentsReady = hasStudentData;
  state.meetingScheduleReady = data.meetingScheduleVersion === 1;
  state.studentArchiveReady = data.studentArchiveVersion === 1;
  state.extendedAttendanceReady = data.extendedAttendanceVersion === 1;
  state.lessonDetailsReady = data.lessonDetailsVersion === 1;
  state.rosterAudit = null;
  if (!state.selectedClassId) {
    const lessons = lessonsOn(state.selectedDate);
    const now = timeNowInTashkent();
    state.selectedClassId = (lessons.find(item => !item.archived && minutes(item.end) > now) || lessons[0])?.id || "";
  }
  render();
}

function activeClassesOn(date) {
  const day = weekday(date);
  return state.classes.filter(item => item.active).flatMap(item => (item.meetings || [{weekday: item.weekday, start: item.start, end: item.end, room: item.room}])
    .filter(meeting => Number(meeting.weekday) === day)
    .map(meeting => ({...item, ...meeting, weekday: day})));
}

function lessonsOn(date) {
  // The Timetable assigns active lessons to periods. A saved record may have
  // an older (or incorrect) time; it must not move a lesson into another slot.
  // Recorded snapshots remain available in lesson history and for archives.
  const active = activeClassesOn(date).map(item => ({...item, date, archived: false,
    archiveId: state.archivedMeetings?.find(meeting => meeting.classId === item.id && meeting.date === date)?.archiveId}));
  const activeIds = new Set(active.map(item => item.id));
  const historicalIds = new Set([
    ...state.logs.filter(log => log.date === date).map(log => log.classId),
    ...state.checklists.filter(item => item.date === date).map(item => item.classId)
  ]);
  const historical = [...historicalIds].filter(id => !activeIds.has(id)).map(id => {
    const log = logFor(id, date);
    const original = state.classes.find(item => item.id === id);
    return {
      id, name: log?.className || original?.name || "Class",
      subject: log?.subject || original?.subject || "",
      start: log?.start || original?.start || "00:00",
      end: log?.end || original?.end || "00:00",
      room: log?.room || original?.room || "", date, archived: true
    };
  });
  return [...active, ...historical].sort((a, b) =>
    minutes(a.start) - minutes(b.start) || minutes(a.end) - minutes(b.end) || String(a.name).localeCompare(String(b.name)));
}

function logFor(id, date) {
  return state.logs.find(log => log.classId === id && log.date === date);
}

function statusFor(item, date) {
  if (item.archiveId) return ["View archived lesson", ""];
  const log = logFor(item.id, date);
  if (log) {
    const status = log.lessonStatus || "Done";
    const style = STANDARD_LESSON_STATUSES.includes(status) ? status.toLowerCase() : "custom";
    return [status, "logged status-" + style];
  }
  if (state.checklists.some(value => value.classId === item.id && value.date === date)) return ["Checklist saved", "logged"];
  if (date !== todayInTashkent()) return [item.archived ? "Archived" : "Scheduled", ""];
  const now = timeNowInTashkent();
  if (now >= minutes(item.start) && now < minutes(item.end)) return ["In progress", "current"];
  if (now < minutes(item.start)) {
    const upcoming = lessonsOn(date).filter(value => !value.archived && minutes(value.start) > now);
    if (upcoming[0] && upcoming[0].id === item.id) return ["Up next", "next"];
  }
  return [item.archived ? "Archived" : now >= minutes(item.end) ? "Finished" : "Scheduled", ""];
}

function classCard(item, date, hue) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "schedule-card";
  button.style.setProperty("--group-hue", hue || "210");
  const selected = state.selectedClassId === item.id && state.selectedDate === date && (!state.selectedStart || state.selectedStart === item.start);
  button.classList.toggle("is-selected", selected);
  button.setAttribute("aria-pressed", String(selected));
  const time = document.createElement("span");
  time.className = "schedule-time";
  time.textContent = item.start;
  const end = document.createElement("small");
  end.textContent = item.end;
  time.append(end);
  const main = document.createElement("span");
  main.className = "schedule-main";
  const name = document.createElement("strong");
  name.textContent = item.name;
  const detail = document.createElement("span");
  detail.textContent = [item.subject, item.room && "Room " + item.room].filter(Boolean).join(" · ");
  main.append(name, detail);
  const [label, className] = statusFor(item, date);
  const status = document.createElement("span");
  status.className = "status-pill " + className;
  status.textContent = label;
  button.append(time, main, status);
  button.addEventListener("click", () => {
    if (item.archiveId && globalThis.DashboardArchive) {
      globalThis.DashboardArchive.open(item.archiveId, item.id + " " + date);
      return;
    }
    if (state.pending || state.savingAll) return;
    saveDraft();
    saveChecklistDraft();
    if (state.selectedClassId !== item.id) $("#student-search").value = "";
    state.selectedDate = date;
    state.selectedClassId = item.id;
    state.selectedStart = item.start;
    render();
    if (typeof matchMedia !== "undefined" && matchMedia("(max-width: 700px)").matches) $("#group-view").scrollIntoView({block: "start"});
  });
  return button;
}

function renderWeekStrip() {
  const strip = $("#week-strip");
  strip.replaceChildren();
  const monday = mondayOf(state.selectedDate);
  for (let offset = 0; offset < 7; offset++) {
    const date = addDays(monday, offset);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "week-day";
    if (date === state.selectedDate) button.setAttribute("aria-current", "date");
    const name = document.createElement("span");
    name.className = "day-name";
    name.textContent = WEEKDAYS[offset].slice(0, 3);
    const number = document.createElement("span");
    number.className = "day-number";
    number.textContent = dateAtUTC(date).getUTCDate();
    const count = document.createElement("span");
    count.className = "day-count";
    const total = lessonsOn(date).length;
    count.textContent = total + (total === 1 ? " class" : " classes");
    button.append(name, number, count);
    button.addEventListener("click", () => changeDate(date));
    strip.append(button);
  }
}

function filteredLessons(date) {
  return lessonsOn(date).filter(item => !state.groupFilter || item.id === state.groupFilter);
}

// Keep the school periods even when no lesson is assigned to a slot.
function schoolPeriods(dates) {
  const weekly = state.classes.filter(item => item.active).flatMap(item => item.meetings || [item]);
  return timetablePeriods(weekly, dates.flatMap(lessonsOn));
}

function shiftHeading(shift, lessons, periods) {
  const heading = document.createElement("h3");
  heading.className = "shift-heading";
  const count = lessons.filter(item => slotShift(item.shift,item.start) === shift).length;
  const cutoff = periods.filter(period => period.shift === shift).reduce((last,p) => p.end > last ? p.end : last,"");
  heading.textContent = shift + " Shift · " + count + (count === 1 ? " class" : " classes") +
    (shift === "Afternoon" ? " · until " + cutoff : "");
  return heading;
}

function afternoonButton(periods) {
  const button = document.createElement("button");
  const afternoon = periods.filter(period => period.shift === "Afternoon");
  button.type = "button";
  button.className = "button button-quiet add-afternoon";
  button.textContent = afternoon.length ? "+ Add later afternoon class" : "+ Add Afternoon Class";
  button.addEventListener("click", () => {
    const number = Math.min(13,Math.max(0,...afternoon.map(p => p.number)) + 1);
    closeWeekPreview();
    openClassDialog(null, {shift:"Afternoon",number,...bellTime("Afternoon",number)});
  });
  return button;
}

function periodLabel(period) {
  return period.number ? "Period " + period.number : "Other time";
}

function renderSchedule() {
  const list = $("#schedule-list");
  list.replaceChildren();
  const date = state.selectedDate;
  const lessons = filteredLessons(date);
  const groupHues = groupHuesFor(state.classes);
  $("#schedule-kicker").textContent = "DAILY TIMETABLE";
  $("#schedule-title").textContent = "Day plan";
  $("#class-count").textContent = lessons.length + (lessons.length === 1 ? " class" : " classes");
  const periods = schoolPeriods([date]);
  periods.forEach((period,index) => {
    if (period.shift !== periods[index-1]?.shift) list.append(shiftHeading(period.shift,lessons,periods));
    const slot = document.createElement("section");
    slot.className = "day-period";
    const heading = document.createElement("h3");
    heading.textContent = periodLabel(period) + " · " + period.start + "–" + period.end;
    slot.append(heading);
    const items = lessons.filter(item => slotShift(item.shift,item.start) === period.shift && item.start === period.start && item.end === period.end);
    items.forEach(item => slot.append(classCard(item, date, groupHues.get(String(item.id)))));
    if (!items.length) {
      const empty = document.createElement("p");
      empty.className = "period-empty";
      empty.textContent = state.groupFilter ? "No lesson for this group" : "No lesson";
      slot.append(empty);
    }
    list.append(slot);
  });
  list.append(afternoonButton(periods));
}

function renderClassFilters() {
  const container = $("#class-filters");
  if (!container) return;
  container.replaceChildren();
  const groups = [...new Map(state.classes.filter(item => item.active).map(item => [item.id, item])).values()];
  const groupHues = groupHuesFor(state.classes);
  if (!groups.some(item => item.id === state.groupFilter)) state.groupFilter = "";
  [{id: "", name: "All groups"}, ...groups].forEach(item => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "class-filter" + (item.id ? " group-filter" : "");
    if (item.id) button.style.setProperty("--group-hue", groupHues.get(String(item.id)) || "210");
    button.textContent = item.name;
    button.setAttribute("aria-pressed", String(state.groupFilter === item.id));
    button.disabled = state.pending || state.savingAll;
    button.addEventListener("click", () => {
      if (state.pending || state.savingAll) return;
      saveDraft(); saveChecklistDraft();
      state.groupFilter = item.id;
      const available = filteredLessons(state.selectedDate);
      if (item.id && available.length) state.selectedClassId = available[0].id;
      $("#student-search").value = "";
      render();
    });
    container.append(button);
  });
  const week = Array.from({length: 7}, (_, i) => addDays(mondayOf(state.selectedDate), i));
  const lessons = week.reduce((sum, date) => sum + activeClassesOn(date).length, 0);
  $("#workspace-summary").textContent = lessons + " lessons this week · " + groups.length + " groups";
}

function groupHuesFor(classes) {
  return new Map([...new Set(classes.filter(item => item.active).map(item => String(item.id)))].sort()
    .map((id, index) => [id, ((210 + index * 137.508) % 360).toFixed(1)]));
}

function renderWeekGrid(container, dates) {
  const groupHues = groupHuesFor(state.classes);
  const orderedPeriods = schoolPeriods(dates);
  const grid = document.createElement("div");
  grid.className = "week-grid";
  grid.setAttribute("role", "table");
  grid.setAttribute("aria-label", "Weekly lesson periods");

  const headerRow = document.createElement("div");
  headerRow.className = "week-grid-row";
  headerRow.setAttribute("role", "row");
  const startHeading = weekGridHeading("Period / time", "time-heading start-heading");
  headerRow.append(startHeading);
  const today = todayInTashkent();
  dates.forEach(date => {
    const heading = weekGridHeading(formatDate(date, {weekday: "long", month: "short", day: "numeric"}), "day-heading");
    heading.classList.toggle("is-today", date === today);
    headerRow.append(heading);
  });
  grid.append(headerRow);

  orderedPeriods.forEach((period,index) => {
    if (period.shift !== orderedPeriods[index-1]?.shift) grid.append(shiftHeading(period.shift,dates.flatMap(filteredLessons),orderedPeriods));
    const row = document.createElement("div");
    row.className = "week-grid-row";
    row.setAttribute("role", "row");
    const start = document.createElement("div");
    start.className = "week-time start-time";
    start.setAttribute("role", "rowheader");
    start.textContent = periodLabel(period);
    const time = document.createElement("span");
    time.textContent = period.start + "–" + period.end;
    start.append(time);
    row.append(start);
    dates.forEach((date, dayIndex) => {
      const items = filteredLessons(date).filter(item => slotShift(item.shift,item.start) === period.shift && item.start === period.start && item.end === period.end)
        .sort((left, right) => String(left.name).localeCompare(String(right.name)));
      const cell = document.createElement("div");
      cell.className = "week-grid-cell";
      cell.setAttribute("role", "cell");
      cell.classList.toggle("is-today", date === today);
      if (items.length) {
        cell.classList.add("is-occupied");
        items.forEach(item => cell.append(weekClassButton(item, date, groupHues.get(String(item.id)))));
      } else {
        const free = document.createElement("span");
        free.className = "week-empty";
        free.textContent = state.groupFilter ? "No lesson for this group" : "No lesson";
        cell.append(free);
      }
      row.append(cell);
    });
    grid.append(row);
  });
  container.append(grid,afternoonButton(orderedPeriods));
}

function weekGridHeading(text, className) {
  const heading = document.createElement("div");
  heading.className = "week-grid-heading " + className;
  heading.setAttribute("role", "columnheader");
  heading.textContent = text;
  return heading;
}

function weekClassButton(item, date, hue) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "week-class-button";
  button.style.setProperty("--group-hue", hue || "210");
  button.classList.toggle("is-selected", state.selectedClassId === item.id && state.selectedDate === date && (!state.selectedStart || state.selectedStart === item.start));
  button.setAttribute("aria-label", item.name + ", " + formatDate(date, {weekday: "long"}) + ", " + item.start + "–" + item.end);
  const name = document.createElement("strong");
  name.textContent = item.name;
  const detail = document.createElement("span");
  detail.textContent = [item.subject, item.room && "Room " + item.room].filter(Boolean).join(" · ");
  const time = document.createElement("span");
  time.textContent = item.start + "–" + item.end;
  button.append(name, detail, time);
  button.addEventListener("click", () => {
    if (state.pending || state.savingAll) return;
    saveDraft();
    saveChecklistDraft();
    state.selectedDate = date;
    state.selectedClassId = item.id;
    state.selectedStart = item.start;
    $("#student-search").value = "";
    closeWeekPreview();
    render();
    if (typeof matchMedia !== "undefined" && matchMedia("(max-width: 700px)").matches) $("#group-view").scrollIntoView({block: "start"});
  });
  return button;
}

function draftKey() {
  return state.selectedClassId + "|" + state.selectedDate;
}

const LESSON_NOTES_HTML_START = '<div data-lesson-notes-html="1">';

function sanitizeLessonNotes(source) {
  const safe = document.createElement("div");
  const allowed = new Set(["DIV", "P", "UL", "OL", "LI", "BR", "STRONG", "EM"]);
  const discard = new Set(["SCRIPT", "STYLE", "IFRAME", "OBJECT", "SVG", "MATH", "FORM"]);
  function copy(node, parent) {
    if (node.nodeType === 3) {
      parent.append(document.createTextNode(node.textContent));
    } else if (node.nodeType === 1 && !discard.has(node.tagName)) {
      // Browsers emit B/I for editor commands; store semantic STRONG/EM tags.
      const tag = ({B: "STRONG", I: "EM"})[node.tagName] || node.tagName;
      const target = allowed.has(tag) ? document.createElement(tag.toLowerCase()) : parent;
      [...node.childNodes].forEach(child => copy(child, target));
      if (target !== parent) parent.append(target);
    }
  }
  [...source.childNodes].forEach(node => copy(node, safe));
  return safe;
}

function lessonNotesHtmlSource(value) {
  if (!value?.startsWith(LESSON_NOTES_HTML_START)) return null;
  const template = document.createElement("template");
  template.innerHTML = value;
  const wrapper = template.content.firstElementChild;
  return wrapper?.getAttribute("data-lesson-notes-html") === "1" ? wrapper : null;
}

function showLessonNotes(target, value) {
  const htmlSource = lessonNotesHtmlSource(value);
  if (htmlSource) target.replaceChildren(...sanitizeLessonNotes(htmlSource).childNodes);
  else target.textContent = value || "";
}

function appendArchivedNoteFields(entry, note) {
  for (const [label, value] of [["Logs", note.notes], ["Notes for next class", note.nextClassNotes]]) {
    if (!value) continue;
    const heading = document.createElement("strong");
    heading.textContent = label;
    const body = document.createElement("div");
    body.className = "lesson-notes-content";
    showLessonNotes(body, value);
    entry.append(heading, body);
  }
}

function readLessonNotes() {
  const safe = sanitizeLessonNotes($("#lesson-notes"));
  return safe.textContent.trim() ? LESSON_NOTES_HTML_START + safe.innerHTML + "</div>" : "";
}

function saveDraft() {
  if (!state.selectedClassId || $("#lesson-form").hidden) return;
  const notes = readLessonNotes();
  const rating = document.querySelector('input[name="rating"]:checked')?.value || "";
  const lessonType = lessonTypeValue();
  const lessonStatus = lessonStatusValue();
  const saved = logFor(state.selectedClassId, state.selectedDate);
  const details = readLessonDetails();
  if (state.savingLessonKey === draftKey() || notes !== (saved?.notes || "") || rating !== String(saved?.rating || "") ||
      lessonType !== (saved?.lessonType || "Lesson") || lessonStatus !== (saved?.lessonStatus || "Done") ||
      LESSON_DETAIL_FIELDS.some(key => details[key] !== (saved?.[key] || ""))) {
    state.drafts.set(draftKey(), {notes, rating, lessonType, lessonStatus, ...details});
  } else {
    state.drafts.delete(draftKey());
  }
  updateTeachingSaveState();
}

function readLessonDetails() {
  return Object.fromEntries(LESSON_DETAIL_FIELDS.map(key => [key, $("#lesson-" + key).value.trim()]));
}

function lessonTypeValue() {
  const selected = document.querySelector('input[name="lesson-type"]:checked')?.value || "Lesson";
  return selected === "__custom" ? $("#custom-lesson-type").value : selected;
}

function lessonStatusValue() {
  const selected = document.querySelector('input[name="lesson-record-status"]:checked')?.value || "Done";
  return selected === "__custom" ? $("#custom-lesson-status").value.trim() : selected;
}

function showCustomLessonType(show) {
  $("#custom-lesson-type-wrap").hidden = !show;
}

function renderLesson() {
  const item = selectedLesson();
  $("#lesson-empty").hidden = Boolean(item);
  $("#lesson-form").hidden = !item;
  $("#edit-class-button").hidden = !item || item.archived;
  if (!item) {
    $("#lesson-title").textContent = "Select a class";
    return;
  }
  const saved = logFor(item.id, state.selectedDate);
  const draft = state.drafts.get(draftKey());
  $("#lesson-title").textContent = formatDate(state.selectedDate, {weekday: "long", month: "short", day: "numeric"});
  $("#lesson-class-name").textContent = item.name;
  $("#studio-class-name").textContent = item.name;
  const studioMeta = $("#studio-class-meta");
  if (studioMeta?.replaceChildren) {
    studioMeta.replaceChildren();
    for (const text of [item.subject, item.start + " – " + item.end, item.room && "Room " + item.room].filter(Boolean)) {
      const line = document.createElement("span");
      line.textContent = text;
      studioMeta.append(line);
    }
  }
  $("#lesson-class-detail").textContent = [item.subject, item.start + "–" + item.end, item.room && "Room " + item.room].filter(Boolean).join(" · ");
  showLessonNotes($("#lesson-notes"), draft ? draft.notes : saved?.notes || "");
  LESSON_DETAIL_FIELDS.forEach(key => { $("#lesson-" + key).value = (draft || saved)?.[key] || ""; });
  $("#record-features-hint").hidden = state.lessonDetailsReady && state.extendedAttendanceReady;
  const lessonType = draft ? draft.lessonType : saved?.lessonType || "Lesson";
  const standardType = STANDARD_LESSON_TYPES.includes(lessonType);
  document.querySelectorAll('input[name="lesson-type"]').forEach(input => {
    input.checked = input.value === (standardType ? lessonType : "__custom");
  });
  $("#custom-lesson-type").value = standardType ? "" : lessonType;
  showCustomLessonType(!standardType);
  const lessonStatus = draft ? draft.lessonStatus : saved?.lessonStatus || "Done";
  const standardStatus = STANDARD_LESSON_STATUSES.includes(lessonStatus);
  document.querySelectorAll('input[name="lesson-record-status"]').forEach(input => {
    input.checked = input.value === (standardStatus ? lessonStatus : "__custom");
  });
  $("#custom-lesson-status-wrap").hidden = standardStatus;
  $("#custom-lesson-status").value = standardStatus ? "" : lessonStatus;
  document.querySelectorAll('input[name="rating"]').forEach(input => {
    input.checked = input.value === String(draft ? draft.rating : saved?.rating || "");
  });
  $("#lesson-status").classList.remove("error");
  $("#lesson-status").textContent = draft ? "Unsaved changes" : saved ? "Saved " + (saved.updatedAt || "") : "Not saved yet";
  $("#save-lesson-button").disabled = Boolean(item.archived && !saved);
}

function selectedLesson() {
  const meetings = lessonsOn(state.selectedDate).filter(item => item.id === state.selectedClassId && !item.archiveId);
  return meetings.find(item => item.start === state.selectedStart) || meetings[0];
}

function checklistKey() {
  return state.selectedClassId + "|" + state.selectedDate;
}

function savedChecklist() {
  return state.checklists.find(item => item.classId === state.selectedClassId && item.date === state.selectedDate);
}

function savedStudentRows() {
  return state.studentRecords.filter(item => item.classId === state.selectedClassId && item.date === state.selectedDate);
}

function checklistRows() {
  const saved = savedChecklist();
  const draft = state.checklistDrafts.get(checklistKey());
  const base = draft ? draft.slice() : saved ? savedStudentRows() : [];
  const seen = new Set(base.map(item => item.studentId));
  state.enrollments.filter(item => item.classId === state.selectedClassId &&
    (!item.joinedOn || item.joinedOn <= state.selectedDate) &&
    (!item.leftOn || state.selectedDate < item.leftOn)).forEach(item => {
      if (seen.has(item.studentId)) return;
      seen.add(item.studentId);
      base.push({studentId: item.studentId, attendance: "present", participation: 0, note: ""});
    });
  return base.sort((a, b) => studentName(a.studentId).localeCompare(studentName(b.studentId)));
}

function studentName(id) {
  return state.students.find(item => item.id === id)?.name ||
    state.archivedStudents.find(item => item.id === id || item.ids?.includes(id))?.name || "Unknown student · " + id;
}

// Compare the two sheet ID columns for one group. Students whose official group
// is this group belong in the report even when their enrollment row is missing.
function compareStudentSheetIds(students, enrollments, classId) {
  const byId = new Map(students.filter(item => item.id).map(item => [String(item.id), item]));
  const memberships = new Map();
  enrollments.filter(item => item.classId === classId && item.studentId).forEach(item => {
    const id = String(item.studentId);
    if (!memberships.has(id)) memberships.set(id, []);
    memberships.get(id).push(item);
  });
  const ids = new Set(memberships.keys());
  students.filter(item => item.id && item.officialGroupId === classId).forEach(item => ids.add(String(item.id)));
  const order = {"enrollment-only": 0, "student-only": 1, matched: 2};
  return [...ids].map(id => {
    const student = byId.get(id);
    const rows = memberships.get(id) || [];
    return {id, name: student?.name || "Unknown student", status: student
      ? rows.length ? "matched" : "student-only" : "enrollment-only",
    enrollmentCount: rows.length, activeEnrollmentCount: rows.filter(item => item.active).length};
  }).sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

function renderRosterAudit() {
  if (state.rosterAudit && state.rosterAudit.classId !== state.selectedClassId) state.rosterAudit = null;
  const report = state.rosterAudit;
  const shown = report && report.classId === state.selectedClassId;
  $("#roster-check").hidden = !shown;
  $("#roster-check-button").disabled = !state.studentsReady || state.rosterAuditBusy;
  $("#roster-check-button").textContent = state.rosterAuditBusy ? "Checking…" : shown ? "Recheck sheet IDs" : "Check sheet IDs";
  if (!shown) return;
  const counts = {matched: 0, "student-only": 0, "enrollment-only": 0};
  report.rows.forEach(item => { counts[item.status]++; });
  $("#roster-check-summary").textContent = report.groupName + ": " + counts.matched + " green, " +
    counts["student-only"] + " orange, " + counts["enrollment-only"] + " red · checked " + report.checkedAt;
  const list = $("#roster-check-list");
  list.replaceChildren();
  if (!report.rows.length) {
    const empty = document.createElement("p");
    empty.className = "student-empty";
    empty.textContent = "No student IDs are linked to this group in either sheet.";
    list.append(empty);
  }
  report.rows.forEach(item => {
    const row = document.createElement("div");
    row.className = "roster-check-row is-" + item.status;
    const identity = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = item.name;
    const id = document.createElement("code");
    id.textContent = item.id;
    identity.append(name, id);
    const detail = document.createElement("span");
    detail.textContent = item.status === "matched"
      ? "In both sheets" + (item.activeEnrollmentCount ? " · active membership" : " · inactive membership")
      : item.status === "student-only"
        ? "In Students; no ClassStudents row for this group"
        : "In ClassStudents; missing from Students" + (item.activeEnrollmentCount ? " · active membership" : " · inactive membership");
    row.append(identity, detail);
    list.append(row);
  });
}

async function checkRosterIds() {
  if (state.pending || state.rosterAuditBusy || !state.studentsReady || !state.selectedClassId) return;
  const classId = state.selectedClassId;
  saveDraft();
  saveChecklistDraft();
  state.rosterAuditBusy = true;
  renderRosterAudit();
  try {
    await loadData();
    if (state.selectedClassId !== classId) return;
    state.rosterAudit = {classId, groupName: state.classes.find(item => item.id === classId)?.name || classId,
      rows: compareStudentSheetIds(state.students, state.enrollments, classId),
      checkedAt: new Date().toLocaleTimeString([], {hour: "2-digit", minute: "2-digit"})};
  } catch (error) { if (typeof window !== "undefined") window.CrashLog?.record(error);
    handleError(error);
  } finally {
    state.rosterAuditBusy = false;
    renderRosterAudit();
  }
}

function markScore(item) {
  return item.attendance === "absent" ? -1 : item.attendance === "excused" ? 0 : Number(item.participation) || 0;
}

function markReason(item) {
  if (item.attendance === "absent") return "Absent −1";
  if (item.attendance === "excused") return "Excused 0";
  if (Number(item.participation) === 1) return attendanceLabel(item.attendance) + " · Participation +1";
  if (Number(item.participation) === -1) return attendanceLabel(item.attendance) + " · Noise −1";
  return attendanceLabel(item.attendance) + " 0";
}

function pointLabel(value) {
  return value + (Math.abs(value) === 1 ? " point" : " points");
}

function readChecklistForm() {
  return [...$("#student-list").querySelectorAll(".student-row")].map(row => ({
    studentId: row.dataset.studentId,
    attendance: row.dataset.attendance,
    participation: Number(row.dataset.participation),
    note: row.querySelector(".student-note").value
  }));
}

function saveChecklistDraft() {
  if (!state.selectedClassId || !state.studentsReady || $("#student-panel").hidden) return;
  const rows = readChecklistForm();
  const saved = savedChecklist() ? savedStudentRows() : state.enrollments.filter(item =>
    item.classId === state.selectedClassId && (!item.joinedOn || item.joinedOn <= state.selectedDate) &&
    (!item.leftOn || state.selectedDate < item.leftOn)).map(item =>
    ({studentId: item.studentId, attendance: "present", participation: 0, note: ""}));
  const same = rows.length === saved.length && rows.every(item => {
    const previous = saved.find(value => value.studentId === item.studentId);
    return previous && item.attendance === previous.attendance &&
      item.participation === Number(previous.participation) && item.note === (previous.note || "");
  });
  if (same && state.savingChecklistKey !== checklistKey()) state.checklistDrafts.delete(checklistKey());
  else state.checklistDrafts.set(checklistKey(), rows);
  $("#checklist-status").textContent = same
    ? savedChecklist() ? "Saved " + savedChecklist().updatedAt : "Not saved yet"
    : "Unsaved changes";
  $("#checklist-status").classList.remove("error");
  updateChecklistSaveButton();
  updateTeachingSaveState();
}

function updateChecklistSaveButton() {
  const button = $("#save-checklist-button");
  if (!button) return;
  const hasRows = Boolean($("#student-list")?.querySelector(".student-row"));
  const unchanged = Boolean(savedChecklist()) && !state.checklistDrafts.has(checklistKey());
  button.disabled = state.pending || (!hasRows && !savedChecklist()) || unchanged;
  button.textContent = unchanged ? "Checklist saved" : state.pending ? "Saving…" : "Save checklist";
}

function updateChecklistStats() {
  const records = readChecklistForm();
  const present = records.filter(item => item.attendance === "present").length;
  const absent = records.filter(item => item.attendance === "absent").length;
  const late = records.filter(item => item.attendance === "late").length;
  const excused = records.filter(item => item.attendance === "excused").length;
  const total = records.reduce((sum, item) => sum + markScore(item), 0);
  const container = $("#checklist-stats");
  container.replaceChildren();
  [[records.length + " students", ""], [present + " present", "present"],
    [absent + " absent", "absent"], [late + " late", "late"], [excused + " excused", "excused"],
    ["Session score " + (total > 0 ? "+" : "") + total, ""]]
    .forEach(([label, style]) => {
      const chip = document.createElement("span");
      chip.className = "checklist-stat " + style;
      chip.textContent = label;
      container.append(chip);
    });
  const bulkButton = $("#bulk-attendance-button");
  const markAbsent = records.length > 0 && present === records.length;
  bulkButton.dataset.attendance = markAbsent ? "absent" : "present";
  bulkButton.textContent = markAbsent ? "❌ Mark whole group absent" : "✅ Mark whole group present";
}

function filterStudentRows() {
  const query = $("#student-search").value.trim().toLocaleLowerCase();
  [...$("#student-list").querySelectorAll(".student-row")].forEach(row => {
    row.hidden = !studentName(row.dataset.studentId).toLocaleLowerCase().includes(query);
  });
}

function updateStudentRow(row) {
  const unavailable = !attends(row.dataset.attendance);
  row.querySelectorAll(".attendance-group .choice-button").forEach(button => {
    button.setAttribute("aria-pressed", String(button.dataset.value === row.dataset.attendance));
  });
  row.querySelectorAll(".participation-group .choice-button").forEach(button => {
    button.setAttribute("aria-pressed", String(Number(button.dataset.value) === Number(row.dataset.participation)));
    button.disabled = unavailable;
  });
  const classTotal = state.studentRecords.filter(item => item.studentId === row.dataset.studentId &&
    item.classId === state.selectedClassId).reduce((sum, item) => sum + markScore(item), 0);
  const archived = state.archivedStudents.some(item => item.id === row.dataset.studentId || item.ids?.includes(row.dataset.studentId));
  row.querySelector(".student-score").textContent = markReason({attendance: row.dataset.attendance,
    participation: row.dataset.participation}) + " · " + pointLabel(classTotal) + " in this class" + (archived ? " · Archived" : "");
}

function renderStudents() {
  const lesson = selectedLesson();
  $("#student-panel").hidden = !lesson;
  if (!lesson) return;
  renderRosterAudit();
  $("#checklist-form").hidden = !state.studentsReady;
  $(".attendance-toolbar").hidden = !state.studentsReady;
  $("#add-student-button").hidden = !state.studentsReady || lesson.archived;
  $("#student-archive-upgrade-hint").hidden = !state.studentsReady || state.studentArchiveReady;
  if (!state.studentsReady) {
    $("#checklist-summary").textContent = "Student records need the updated Apps Script. Run setupDashboard and deploy its new version.";
    $("#checklist-stats").replaceChildren();
    return;
  }
  const saved = savedChecklist();
  const rows = checklistRows();
  const list = $("#student-list");
  list.replaceChildren();
  $("#checklist-summary").textContent = saved
    ? "Review or correct this meeting's saved attendance."
    : "Everyone starts present with 0 points. Save to record this meeting.";
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "student-empty";
    empty.textContent = lesson.archived ? "No saved attendance for this meeting." : "Add a student to this group to start taking attendance.";
    list.append(empty);
  }
  rows.forEach((item, index) => {
    const row = document.createElement("div");
    row.className = "student-row";
    row.dataset.studentId = item.studentId;
    row.dataset.attendance = item.attendance;
    row.dataset.participation = String(item.participation);
    const identity = document.createElement("div");
    identity.className = "student-identity";
    const history = document.createElement("button");
    history.type = "button";
    history.className = "student-name-button";
    history.textContent = studentName(item.studentId);
    history.setAttribute("aria-label", "View history for " + studentName(item.studentId));
    history.addEventListener("click", () => openStudentHistory(item.studentId));
    const score = document.createElement("span");
    score.className = "student-score";
    identity.append(history, score);
    const student = state.students.find(value => value.id === item.studentId);
    if (student) {
      const deleteButton = document.createElement("button");
      deleteButton.type = "button";
      deleteButton.className = "student-delete-button";
      deleteButton.setAttribute("aria-label", "Archive " + student.name);
      deleteButton.title = state.studentArchiveReady ? "Archive student" : "Update Apps Script to archive students";
      deleteButton.disabled = !state.studentArchiveReady;
      deleteButton.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/></svg>';
      deleteButton.addEventListener("click", () => archiveStudent(student.id));
      identity.append(deleteButton);
    }
    const attendance = document.createElement("div");
    attendance.className = "choice-group attendance-group";
    attendance.setAttribute("role", "group");
    attendance.setAttribute("aria-label", "Attendance for " + studentName(item.studentId));
    ATTENDANCE_OPTIONS.forEach(([value, label]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "choice-button is-" + value;
      button.disabled = !state.extendedAttendanceReady && (value === "late" || value === "excused");
      if (button.disabled) button.title = "Update Apps Script to enable Late and Excused";
      button.dataset.value = value;
      button.textContent = label;
      button.addEventListener("click", () => {
        row.dataset.attendance = value;
        if (!attends(value)) row.dataset.participation = "0";
        updateStudentRow(row);
        saveChecklistDraft();
        updateChecklistStats();
      });
      attendance.append(button);
    });
    const participation = document.createElement("div");
    participation.className = "choice-group participation-group";
    participation.setAttribute("role", "group");
    participation.setAttribute("aria-label", "Participation for " + studentName(item.studentId));
    [["1", "+1", "Participation"], ["0", "0", "No change"], ["-1", "−1", "Noise"]].forEach(([value, label, meaning]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "choice-button" + (value === "-1" ? " is-noise" : "");
      button.dataset.value = value;
      button.textContent = label;
      button.setAttribute("aria-label", meaning + " " + label + " for " + studentName(item.studentId));
      button.addEventListener("click", () => {
        row.dataset.participation = value;
        updateStudentRow(row);
        saveChecklistDraft();
        updateChecklistStats();
      });
      participation.append(button);
    });
    const noteButton = document.createElement("button");
    noteButton.type = "button";
    noteButton.className = "note-toggle";
    noteButton.textContent = item.note ? "Edit note" : "+ Note";
    noteButton.classList.toggle("has-note", Boolean(item.note));
    noteButton.setAttribute("aria-expanded", "true");
    const noteId = "student-note-" + index;
    noteButton.setAttribute("aria-controls", noteId);
    const noteLabel = document.createElement("label");
    noteLabel.id = noteId;
    noteLabel.className = "student-note-wrap";

    noteLabel.textContent = "";
    const note = document.createElement("textarea");
    note.className = "student-note";
    note.rows = 1;
    note.maxLength = 300;
    note.placeholder = "Add note…";
    note.setAttribute("aria-label", "Note for " + studentName(item.studentId));
    note.value = item.note || "";
    noteLabel.append(note);
    noteButton.addEventListener("click", () => {
      const isOpen = noteLabel.classList.toggle("is-collapsed") === false;
      noteButton.setAttribute("aria-expanded", String(isOpen));
      if (isOpen) note.focus();
    });
    note.addEventListener("input", () => {
      noteButton.textContent = note.value ? "Edit note" : "+ Note";
      noteButton.classList.toggle("has-note", Boolean(note.value));
      saveChecklistDraft();
    });
    row.append(identity, attendance, participation, noteLabel);
    updateStudentRow(row);
    list.append(row);
  });
  filterStudentRows();
  updateChecklistStats();
  $("#save-checklist-button").hidden = lesson.archived && !saved;
  $("#save-checklist-button").disabled = !rows.length;
  $("#bulk-attendance-button").disabled = !rows.length;
  saveChecklistDraft();
}

function openStudentHistory(studentId) {
  saveChecklistDraft();
  state.selectedStudentId = studentId;
  const student = state.students.find(item => item.id === studentId);
  const archivedStudent = state.archivedStudents.find(item => item.id === studentId || item.ids?.includes(studentId));
  if (!student && !archivedStudent) return;
  $("#history-title").textContent = (student || archivedStudent).name + (archivedStudent ? " · archived history" : " · history");
  $("#rename-student-form").hidden = Boolean(archivedStudent);
  $("#rename-student-name").value = (student || archivedStudent).name;
  $("#history-error").hidden = true;
  const records = state.studentRecords.filter(item => item.studentId === studentId)
    .sort((a, b) => b.date.localeCompare(a.date));
  const currentTotal = records.filter(item => item.classId === state.selectedClassId)
    .reduce((sum, item) => sum + markScore(item), 0);
  const overallTotal = records.reduce((sum, item) => sum + markScore(item), 0);
  $("#student-totals").textContent = "This class: " + pointLabel(currentTotal) +
    " · Overall: " + pointLabel(overallTotal);
  const list = $("#student-history");
  list.replaceChildren();
  if (!records.length) {
    const empty = document.createElement("p");
    empty.textContent = "No saved class meetings yet.";
    list.append(empty);
  }
  records.forEach(item => {
    const entry = document.createElement("div");
    entry.className = "history-entry";
    const title = document.createElement("strong");
    const className = state.classes.find(value => value.id === item.classId)?.name || "Class";
    title.textContent = formatDate(item.date, {month: "short", day: "numeric", year: "numeric"}) + " · " + className;
    const reason = document.createElement("span");
    reason.textContent = markReason(item);
    entry.append(title, reason);
    if (item.note) {
      const note = document.createElement("p");
      note.textContent = item.note;
      entry.append(note);
    }
    list.append(entry);
  });
  $("#remove-student-button").hidden = Boolean(archivedStudent);
  $("#remove-student-button").disabled = !state.studentArchiveReady;
  $("#remove-student-button").title = state.studentArchiveReady ? "Archive student" : "Update Apps Script to archive students";
  $("#history-dialog").showModal();
}

function renderPreviousNotes() {
  const list = $("#previous-notes-list");
  list.replaceChildren();
  if (!state.selectedClassId) return;
  const previous = state.logs.concat(state.archivedLessonNotes || [])
    .filter(item => item.classId === state.selectedClassId && item.date < state.selectedDate)
    .sort((a, b) => b.date.localeCompare(a.date));
  $("#previous-records-hint").textContent = previous.length
    ? previous.length + (previous.length === 1 ? " saved lesson" : " saved lessons") + " · Latest: " +
      formatDate(previous[0].date, {weekday: "short", month: "short", day: "numeric"})
    : state.archivedLessonNotesError ? "Archived notes unavailable" : "No saved lessons yet";
  if (state.archivedLessonNotesError) {
    const error = document.createElement("p");
    error.className = "dialog-error";
    error.textContent = state.archivedLessonNotesError;
    list.append(error);
  } else if (!previous.length) {
    const empty = document.createElement("p");
    empty.className = "previous-notes-empty";
    empty.textContent = "No earlier records for this group yet.";
    list.append(empty);
    return;
  }
  previous.forEach(item => {
    const entry = document.createElement("article");
    entry.className = "previous-note";
    const date = document.createElement("span");
    date.className = "previous-note-date";
    date.textContent = formatDate(item.date, {weekday: "short", month: "short", day: "numeric", year: "numeric"});
    if (item.sourceClassName) {
      const source = document.createElement("small");
      source.className = "archived-note-source";
      source.textContent = "Archived from " + item.sourceClassName;
      entry.append(date, source);
      if (item.lessonTitle) {
        const title = document.createElement("h3");
        title.className = "archived-note-title";
        title.textContent = item.lessonTitle;
        entry.append(title);
      }
      appendArchivedNoteFields(entry, item);
      list.append(entry);
      return;
    }
    const notes = document.createElement("div");
    notes.className = "lesson-notes-content";
    showLessonNotes(notes, item.notes || "No notes added.");
    entry.append(date, notes);
    appendLessonDetails(entry, item);
    const details = document.createElement("small");
    details.textContent = (item.lessonType || "Lesson") + " · " + (item.lessonStatus || "Done");
    entry.append(details);
    if (item.rating) {
      const rating = document.createElement("small");
      rating.textContent = "Class rating: " + item.rating + "/5";
      entry.append(rating);
    }
    const actions = document.createElement("div");
    actions.className = "record-actions";
    ["Edit", "Delete"].forEach(label => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "record-icon-button " + (label === "Edit" ? "record-edit-button" : "record-delete-button");
      button.setAttribute("aria-label", label + " lesson record for " + item.date);
      button.title = label + " lesson record";
      button.innerHTML = label === "Edit" ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15v5Z"/></svg>' : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/></svg>';
      button.addEventListener("click", () => openRecordDialog(item, label === "Delete"));
      actions.append(button);
    });
    entry.append(actions);
    list.append(entry);
  });
  list.scrollTop = 0;
}

function appendLessonDetails(entry, item) {
  [["unit", "Unit"], ["lessonTitle", "Lesson title"], ["nextClassNotes", "Next class"]].forEach(([key, label]) => {
    if (!item[key]) return;
    const detail = document.createElement("p");
    detail.className = "lesson-record-detail";
    const title = document.createElement("strong");
    title.textContent = label + ": ";
    detail.append(title, document.createTextNode(item[key]));
    entry.append(detail);
  });
}

function openAttendanceHistory() {
  state.attendanceHistory = state.checklists
    .filter(item => item.classId === state.selectedClassId && item.date < state.selectedDate)
    .sort((a, b) => b.date.localeCompare(a.date));
  state.attendanceHistoryIndex = 0;
  renderAttendanceHistory();
  $("#attendance-history-dialog").showModal();
}

function renderAttendanceHistory() {
  const item = state.attendanceHistory[state.attendanceHistoryIndex];
  const list = $("#attendance-history-list");
  list.replaceChildren();
  $("#attendance-history-date").textContent = item
    ? formatDate(item.date, {weekday: "long", month: "long", day: "numeric", year: "numeric"})
    : "No previous attendance recorded";
  $("#attendance-history-summary").textContent = item
    ? "Saved attendance and student notes from this class. This view is read-only."
    : "There are no saved attendance checklists before this class yet.";
  $("#attendance-history-older").disabled = !item || state.attendanceHistoryIndex >= state.attendanceHistory.length - 1;
  $("#attendance-history-newer").disabled = !item || state.attendanceHistoryIndex === 0;
  if (!item) return;
  const records = state.studentRecords.filter(record => record.classId === item.classId && record.date === item.date)
    .sort((a, b) => studentName(a.studentId).localeCompare(studentName(b.studentId)));
  if (!records.length) {
    const empty = document.createElement("p");
    empty.className = "previous-notes-empty";
    empty.textContent = "No student details were saved for this class.";
    list.append(empty);
    return;
  }
  records.forEach(record => {
    const row = document.createElement("article");
    row.className = "attendance-history-row is-" + record.attendance;
    const name = document.createElement("strong");
    name.textContent = record.studentName || studentName(record.studentId);
    const attendance = document.createElement("span");
    attendance.textContent = attendanceLabel(record.attendance);
    const participation = document.createElement("span");
    const points = Number(record.participation);
    participation.textContent = !attends(record.attendance) ? "—" : points > 0 ? "+1" : points < 0 ? "−1 (Noise)" : "0";
    const note = document.createElement("p");
    note.textContent = record.note || "No note";
    row.append(name, attendance, participation, note);
    list.append(row);
  });
}

function render() {
  const group = selectedLesson();
  $("#schedule-view").hidden = false;
  $("#group-view").hidden = !group;
  $("#week-strip").hidden = false;
  $(".view-switch").hidden = false;
  $("#add-class-button").hidden = false;
  $("#teaching-empty").hidden = Boolean(group);
  if (group) {
    $("#group-name").textContent = group.name;
    $("#group-detail").textContent = [formatDate(state.selectedDate, {weekday: "long", month: "long", day: "numeric", year: "numeric"}),
      group.subject, group.start + "–" + group.end, group.room && "Room " + group.room].filter(Boolean).join(" · ");
  }
  $("#chosen-date").textContent = formatDate(state.selectedDate, {weekday: "long", month: "long", day: "numeric", year: "numeric"});
  $("#today-button").title = "Return to today";
  $("#page-title").textContent = group ? "Group record" : state.view === "day"
    ? state.selectedDate === todayInTashkent() ? "Today’s classes" : "Daily timetable"
    : "Your teaching week";
  $("#page-subtitle").textContent = group ? "Previous notes, this meeting's note, and student attendance in one place."
    : "Your schedule and lesson notes in one place.";
  $("#day-view-button").setAttribute("aria-pressed", String(state.view === "day"));
  $("#week-view-button").setAttribute("aria-pressed", String(state.view === "week"));
  $("#previous-date").setAttribute("aria-label", state.view === "week" ? "Previous week" : "Previous day");
  $("#next-date").setAttribute("aria-label", state.view === "week" ? "Next week" : "Next day");
  renderClassFilters();
  renderWeekStrip();
  renderSchedule();
  if (state.view === "week") renderWeekPreview();
  renderLesson();
  globalThis.MprDesk?.renderInline();
  renderPreviousNotes();
  renderStudents();
  updateTeachingSaveState();
}

function changeDate(date) {
  if (state.pending || state.savingAll) return;
  saveDraft();
  saveChecklistDraft();
  state.selectedDate = date;
  state.selectedStart = "";
  if (!filteredLessons(date).some(item => item.id === state.selectedClassId)) state.selectedClassId = filteredLessons(date)[0]?.id || "";
  render();
}

function openClassDialog(item, defaults = {}) {
  if (state.pending || state.savingAll) return;
  $("#class-form").reset();
  $("#additional-class-meetings").replaceChildren();
  $("#class-error").hidden = true;
  $("#class-id").value = item?.id || "";
  $("#group-id-fields").hidden = Boolean(item);
  $("#class-dialog-title").textContent = item ? "Edit class" : "Add class";
  $("#archive-class-button").hidden = !item;
  if (item) {
    $("#class-name").value = item.name;
    $("#class-subject").value = item.subject;
    $("#class-weekday").value = String(item.weekday);
    $("#class-start").value = item.start;
    $("#class-end").value = item.end;
    $("#class-room").value = item.room || "";
    (item.meetings || []).slice(1).forEach(meeting => appendClassMeeting(meeting));
  } else {
    $("#random-group-id").checked = true;
    updateGroupIdFields();
    $("#class-weekday").value = String(defaults.weekday || weekday(state.selectedDate));
    $("#class-start").value = defaults.start || "";
    $("#class-end").value = defaults.end || "";
  }
  const start = $("#class-start").value;
  $("#class-shift").value = slotShift(item?.shift || defaults.shift,start);
  $("#class-period").value = item?.periodNumber || defaults.number || (start ? nearestPeriod($("#class-shift").value,start) : 1);
  $("#class-form").dataset.original = item ? JSON.stringify({weekday:item.weekday,start:item.start,updatedAt:item.updatedAt}) : "";
  updateAddClassMeetingButton();
  $("#class-dialog").showModal();
  $("#class-name").focus();
}

let nextMeetingFieldId = 0;
function appendClassMeeting(meeting = {}) {
  if ($("#additional-class-meetings").children.length >= 6) return;
  const fieldId = ++nextMeetingFieldId;
  const card = document.createElement("div");
  card.className = "additional-meeting";
  card.innerHTML = '<div class="additional-meeting-heading"><strong>Another day</strong><button type="button" class="button button-text remove-meeting">Remove</button></div>' +
    '<div class="form-row"><div><label for="meeting-day-' + fieldId + '">Weekday</label><select id="meeting-day-' + fieldId + '" class="meeting-weekday" required>' +
    WEEKDAYS.map((day, index) => '<option value="' + (index + 1) + '">' + day + '</option>').join('') +
    '</select></div><div><label for="meeting-room-' + fieldId + '">Room (optional)</label><input id="meeting-room-' + fieldId + '" class="meeting-room" maxlength="120" placeholder="e.g. 201"></div></div>' +
    '<div class="form-row"><div><label for="meeting-start-' + fieldId + '">Starts</label><input id="meeting-start-' + fieldId + '" class="meeting-start" type="time" required></div>' +
    '<div><label for="meeting-end-' + fieldId + '">Ends</label><input id="meeting-end-' + fieldId + '" class="meeting-end" type="time" required></div></div>';
  const used = new Set([Number($("#class-weekday").value),
    ...[...$("#additional-class-meetings").querySelectorAll(".meeting-weekday")].map(input => Number(input.value))]);
  card.querySelector(".meeting-weekday").value = String(meeting.weekday ||
    [1, 2, 3, 4, 5, 6, 7].find(day => !used.has(day)) || 1);
  card.querySelector(".meeting-start").value = meeting.start || "";
  card.querySelector(".meeting-end").value = meeting.end || "";
  card.querySelector(".meeting-room").value = meeting.room || "";
  card.querySelector(".remove-meeting").addEventListener("click", () => {
    card.remove();
    updateAddClassMeetingButton();
  });
  $("#additional-class-meetings").append(card);
  updateAddClassMeetingButton();
}

function updateAddClassMeetingButton() {
  $("#add-class-meeting").disabled = !state.meetingScheduleReady || $("#additional-class-meetings").children.length >= 6;
  $("#meeting-upgrade-hint").hidden = state.meetingScheduleReady;
}

function additionalClassMeetings() {
  return [...$("#additional-class-meetings").children].map(card => ({
    weekday: Number(card.querySelector(".meeting-weekday").value),
    start: card.querySelector(".meeting-start").value,
    end: card.querySelector(".meeting-end").value,
    room: card.querySelector(".meeting-room").value.trim()
  }));
}

function updateGroupIdFields() {
  const useRandomId = $("#random-group-id").checked;
  $("#custom-group-id-wrap").hidden = useRandomId;
  $("#custom-group-id").required = !useRandomId;
  if (useRandomId) $("#custom-group-id").value = "";
  else $("#custom-group-id").focus();
}

function upsert(items, match, value) {
  const index = items.findIndex(match);
  if (index < 0) items.push(value);
  else items[index] = value;
}

function applyEnrollment(enrollment) {
  if (!enrollment) return;
  const active = state.enrollments.find(item => item.classId === enrollment.classId &&
    item.studentId === enrollment.studentId && item.active);
  if (active) Object.assign(active, enrollment);
  else if (enrollment.active) state.enrollments.push(enrollment);
}

function applyChecklist(saved) {
  const payload = saved.checklist;
  if (!payload) throw new Error("The checklist save response was incomplete. Reload the dashboard.");
  upsert(state.checklists, item => item.classId === saved.classId && item.date === saved.date, {
    classId: saved.classId, date: saved.date, revision: saved.revision,
    updatedAt: saved.updatedAt, storage: "json-v1", recordCount: payload.records.length,
    classInfo: payload.classInfo, records: payload.records
  });
  state.studentRecords = state.studentRecords.filter(item => item.classId !== saved.classId || item.date !== saved.date);
  payload.records.forEach(item => state.studentRecords.push({
    classId: saved.classId, date: saved.date, studentId: item.studentId,
    studentName: item.studentName, attendance: item.attendance,
    participation: Number(item.participation), note: item.note, updatedAt: saved.updatedAt
  }));
}

async function archiveStudent(studentId) {
  if (state.pending) return;
  const student = state.students.find(item => item.id === studentId);
  if (!student) return;
  if (!state.studentArchiveReady) {
    setNotice('Student archiving needs the updated Apps Script backend.', true);
    return;
  }
  if (!confirm('Archive ' + student.name + '? They will leave all active groups. Their ID, group history, and saved attendance will be kept.')) return;
  saveChecklistDraft();
  state.pending = true;
  try {
    const data = await request('archiveStudent', {token: state.token, studentId});
    if (!Array.isArray(data.archivedStudents) || !Array.isArray(data.students) ||
        !data.archivedStudents.some(item => item.id === studentId && item.name === student.name) ||
        data.students.some(item => item.id === studentId)) {
      throw new Error('Student archive was not confirmed. Reload the dashboard and check ArchivedStudents.');
    }
    state.checklistDrafts.forEach((rows, key) => {
      const [classId, date] = key.split('|');
      const hasSavedChecklist = data.checklists.some(item => item.classId === classId && item.date === date);
      if (!hasSavedChecklist) state.checklistDrafts.set(key, rows.filter(item => item.studentId !== studentId));
    });
    state.selectedStudentId = '';
    if ($('#history-dialog').open) $('#history-dialog').close();
    applyDashboardData(data);
    setNotice(student.name + ' moved to ArchivedStudents. Saved attendance was kept.');
  } catch (error) { if (typeof window !== "undefined") window.CrashLog?.record(error);
    if (isSessionError(error) && $('#history-dialog').open) $('#history-dialog').close();
    handleError(error);
  } finally {
    state.pending = false;
    updateChecklistSaveButton();
  }
}

function finishWrite(message) {
  state.rosterAudit = null;
  render();
  setNotice(message);
}

$("#endpoint-form").addEventListener("submit", event => {
  event.preventDefault();
  const endpoint = $("#endpoint-input").value.trim();
  if (!validEndpoint(endpoint)) {
    setAccessError("Enter the deployed Apps Script URL ending in /exec.");
    return;
  }
  state.endpoint = endpoint;
  localStorage.setItem(ENDPOINT_STORAGE_KEY, endpoint);
  setAccessError("");
  updateAccess();
  $("#username-input").focus();
});

$("#settings-button").addEventListener("click", () => {
  if (typeof window !== "undefined" && window.CrashLog) { window.CrashLog.open(); return; }
  changeConnection();
});

$("#change-connection-button").addEventListener("click", changeConnection);

function changeConnection() {
  if (state.pending || state.savingAll) return;
  if (state.token) {
    setNotice("Sign out before changing the Apps Script connection.");
    return;
  }
  state.endpoint = "";
  if (typeof window !== "undefined") window.CrashLog?.close();
  localStorage.removeItem(ENDPOINT_STORAGE_KEY);
  $("#endpoint-input").value = "";
  setAccessError("");
  updateAccess();
  $("#endpoint-input").focus();
}

$("#login-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (state.pending) return;
  state.pending = true;
  $("#login-button").disabled = true;
  $("#login-button").textContent = "Signing in…";
  setAccessError("");
  let authenticated = false;
  try {
    const response = await request("login", {
      username: $("#username-input").value.trim(),
      password: $("#password-input").value
    });
    if (!response.token) throw new Error("The login response did not include a session.");
    state.token = response.token;
    state.view = "week";
    state.selectedDate = todayInTashkent();
    state.selectedClassId = "";
    localStorage.setItem(SESSION_STORAGE_KEY, state.token);
    authenticated = true;
    updateAccess();
    $("#password-input").value = "";
    await loadData();
    setNotice("");
  } catch (error) { if (typeof window !== "undefined") window.CrashLog?.record(error);
    if (!authenticated || isSessionError(error)) {
      clearSession();
      handleError(error, "access");
    } else {
      setNotice(error.message, true);
    }
  } finally {
    state.pending = false;
    $("#login-button").disabled = false;
    $("#login-button").textContent = "Sign in";
  }
});

$("#sign-out-button").addEventListener("click", () => {
  if (state.pending || state.savingAll) return;
  const token = state.token;
  clearSession();
  state.classes = [];
  state.logs = [];
  state.students = [];
  state.archivedStudents = [];
  state.enrollments = [];
  state.checklists = [];
  state.studentRecords = [];
  state.studentsReady = false;
  state.meetingScheduleReady = false;
  state.studentArchiveReady = false;
  state.selectedClassId = "";
  state.selectedStudentId = "";
  state.drafts.clear();
  state.checklistDrafts.clear();
  updateAccess();
  setNotice("");
  request("logout", {token}).catch(() => {});
});

$("#previous-date").addEventListener("click", () => changeDate(addDays(state.selectedDate, state.view === "week" ? -7 : -1)));
$("#next-date").addEventListener("click", () => changeDate(addDays(state.selectedDate, state.view === "week" ? 7 : 1)));
$("#today-button").addEventListener("click", () => changeDate(todayInTashkent()));
$("#back-to-schedule").addEventListener("click", () => {
  if (state.pending || state.savingAll) return;
  saveDraft();
  saveChecklistDraft();
  state.selectedClassId = "";
  render();
  $("#schedule-view").scrollIntoView({behavior: "smooth", block: "start"});
});
$("#student-search").addEventListener("input", filterStudentRows);
$("#previous-attendance-button").addEventListener("click", openAttendanceHistory);
$("#previous-records").addEventListener("toggle", event => {
  if (event.currentTarget.open) {
    const list = $("#previous-notes-list");
    list.scrollTop = 0;
  }
});
$("#attendance-history-older").addEventListener("click", () => {
  if (state.attendanceHistoryIndex < state.attendanceHistory.length - 1) state.attendanceHistoryIndex++;
  renderAttendanceHistory();
});
$("#attendance-history-newer").addEventListener("click", () => {
  if (state.attendanceHistoryIndex > 0) state.attendanceHistoryIndex--;
  renderAttendanceHistory();
});
$("#close-attendance-history").addEventListener("click", () => $("#attendance-history-dialog").close());
$("#bulk-attendance-button").addEventListener("click", event => {
  const attendance = event.currentTarget.dataset.attendance === "absent" ? "absent" : "present";
  [...$("#student-list").querySelectorAll(".student-row")].forEach(row => {
    row.dataset.attendance = attendance;
    if (attendance === "absent") row.dataset.participation = "0";
    updateStudentRow(row);
  });
  saveChecklistDraft();
  updateChecklistStats();
});
let weekCloseTimer;
function syncWeekControls() {
  const open = state.view === "week";
  $("#week-preview").hidden = !open;
  $("#week-view-button").setAttribute("aria-expanded", String(open));
  $("#week-view-button").setAttribute("aria-pressed", String(open));
  $("#day-view-button").setAttribute("aria-pressed", String(!open));
  $("#previous-date").setAttribute("aria-label", open ? "Previous week" : "Previous day");
  $("#next-date").setAttribute("aria-label", open ? "Next week" : "Next day");
}
function renderWeekPreview() {
  const monday = mondayOf(state.selectedDate);
  const dates = Array.from({length: 7}, (_, index) => addDays(monday, index));
  // Always show Monday–Friday; include weekends if there are lessons.
  const visibleDates = dates.filter((date, index) => index < 5 || lessonsOn(date).length);
  $("#week-preview-title").textContent = "Week plan · " + formatDate(monday, {month: "short", day: "numeric"}) + "–" + formatDate(visibleDates.at(-1), {month: "short", day: "numeric"});
  $("#week-preview-grid").replaceChildren();
  renderWeekGrid($("#week-preview-grid"), visibleDates);
}
function openWeekPreview() {
  clearTimeout(weekCloseTimer);
  state.view = "week";
  syncWeekControls();
  positionWeekPreview();
  renderWeekPreview();
}
function positionWeekPreview() {
  const panel = $("#week-preview");
  if (window.innerWidth <= 700) {
    // Small screens use the viewport's inset edges, not the trigger's position.
    ["top", "left", "width", "height", "max-height", "transform"].forEach(property => panel.style.removeProperty(property));
    return;
  }
  const button = $("#week-view-button").getBoundingClientRect();
  const beside = window.innerWidth - button.right - 28 >= 720;
  const top = beside ? 70 : Math.min(button.bottom + 8, window.innerHeight - 180);
  panel.style.top = Math.max(12, top) + "px";
  panel.style.maxHeight = (window.innerHeight - Math.max(12, top) - 12) + "px";
  panel.style.left = beside ? (button.right + 12) + "px" : "12px";
  panel.style.width = beside ? Math.min(1120, window.innerWidth - button.right - 24) + "px" : "calc(100vw - 24px)";
  panel.style.transform = "none";
}
function closeWeekPreview(restoreFocus = false) {
  clearTimeout(weekCloseTimer);
  state.view = "day";
  syncWeekControls();
  if (restoreFocus) $("#week-view-button").focus();
}
function leaveWeekPreview(event) {
  if (event.pointerType === "touch") return;
  weekCloseTimer = setTimeout(() => closeWeekPreview(), 220);
}
$("#day-view-button").addEventListener("click", () => closeWeekPreview());
$("#week-view-button").addEventListener("click", event => {
  openWeekPreview();
  if (event.detail === 0) $("#close-week-preview").focus();
});
$("#week-view-button").addEventListener("pointerenter", event => {
  if (event.pointerType === "mouse" && window.innerWidth > 700) openWeekPreview();
});
$("#week-view-button").addEventListener("pointerleave", leaveWeekPreview);
$("#week-preview").addEventListener("pointerenter", () => clearTimeout(weekCloseTimer));
$("#week-preview").addEventListener("pointerleave", leaveWeekPreview);
$("#close-week-preview").addEventListener("click", () => closeWeekPreview(true));
$("#week-view-button").addEventListener("keydown", event => {
  if (event.key === "ArrowDown") {
    event.preventDefault(); openWeekPreview(); $("#close-week-preview").focus();
  }
});
document.addEventListener?.("pointerdown", event => {
  if (state.view === "week" && !$("#week-preview").contains(event.target) && !$("#week-view-button").contains(event.target)) closeWeekPreview();
});
document.addEventListener?.("keydown", event => {
  if (event.key === "Escape" && state.view === "week") { event.preventDefault(); closeWeekPreview(true); }
});
document.addEventListener?.("focusin", event => {
  if (state.view === "week" && !$("#week-preview").contains(event.target) && !$("#week-view-button").contains(event.target)) closeWeekPreview();
});
if (typeof window !== "undefined") window.addEventListener("resize", () => {
  if (state.view === "week") positionWeekPreview();
});
$("#add-class-button").addEventListener("click", () => openClassDialog(null));
$("#edit-class-button").addEventListener("click", () => {
  const selected = selectedLesson();
  const item = state.classes.find(value => value.id === selected?.id && value.active &&
    (value.meetings || [value]).some(meeting => Number(meeting.weekday) === weekday(state.selectedDate) && meeting.start === selected.start));
  if (item) openClassDialog(item);
});
$("#close-dialog").addEventListener("click", () => $("#class-dialog").close());
$("#cancel-class-button").addEventListener("click", () => $("#class-dialog").close());
$("#random-group-id").addEventListener("change", updateGroupIdFields);
$("#add-class-meeting").addEventListener("click", () => appendClassMeeting());
$("#class-dialog").addEventListener("click", event => {
  if (event.target === $("#class-dialog")) $("#class-dialog").close();
});

function setClassBellTimes() {
  const period = Number($("#class-period").value);
  if (!Number.isInteger(period) || period < 1) return;
  const bell = bellTime($("#class-shift").value,period);
  $("#class-start").value = bell.start;
  $("#class-end").value = bell.end;
}
$("#class-period").addEventListener("change",setClassBellTimes);
$("#class-shift").addEventListener("change",setClassBellTimes);
$("#class-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (state.pending) return;
  const item = {
    id: $("#class-id").value || undefined,
    original: JSON.parse($("#class-form").dataset.original || "null"),
    shift:$("#class-shift").value, periodNumber:Number($("#class-period").value),
    requestedId: !$("#class-id").value && !$("#random-group-id").checked
      ? $("#custom-group-id").value.trim() : undefined,
    name: $("#class-name").value.trim(),
    subject: $("#class-subject").value.trim(),
    weekday: Number($("#class-weekday").value),
    start: $("#class-start").value,
    end: $("#class-end").value,
    room: $("#class-room").value.trim(),
    meetings: additionalClassMeetings()
  };
  if (!item.id && !$("#random-group-id").checked && !item.requestedId) {
    $("#class-error").textContent = "Enter a custom group ID or choose random ID generation.";
    $("#class-error").hidden = false;
    return;
  }
  if (item.requestedId && !/^[A-Za-z0-9][A-Za-z0-9._ -]{0,79}$/.test(item.requestedId)) {
    $("#class-error").textContent = "Group ID must start with a letter or number and use only letters, numbers, spaces, dots, underscores, or hyphens.";
    $("#class-error").hidden = false;
    return;
  }
  const allMeetings = [{weekday: item.weekday, start: item.start, end: item.end, room: item.room}, ...item.meetings];
  if (new Set(allMeetings.map(meeting => meeting.weekday)).size !== allMeetings.length) {
    $("#class-error").textContent = "Choose each weekday only once for this class.";
    $("#class-error").hidden = false;
    return;
  }
  if (allMeetings.some(meeting => meeting.start >= meeting.end)) {
    $("#class-error").textContent = "End time must be after start time for every meeting.";
    $("#class-error").hidden = false;
    return;
  }
  const conflict = state.classes.filter(existing => existing.active && existing.id !== item.id)
    .flatMap(existing => (existing.meetings || [existing]).map(meeting => ({name: existing.name, ...meeting})))
    .find(existing => allMeetings.some(meeting => Number(existing.weekday) === meeting.weekday &&
      minutes(meeting.start) < minutes(existing.end) && minutes(meeting.end) > minutes(existing.start)));
  if (conflict) {
    $("#class-error").textContent = "A meeting overlaps with " + conflict.name + " (" +
      conflict.start + "–" + conflict.end + ") on " + WEEKDAYS[Number(conflict.weekday) - 1] + ".";
    $("#class-error").hidden = false;
    return;
  }
  state.pending = true;
  $("#save-class-button").disabled = true;
  $("#save-class-button").textContent = "Saving…";
  $("#class-error").hidden = true;
  try {
    const saved = await request("saveClass", {token: state.token, class: item});
    $("#class-dialog").close();
    state.selectedClassId = saved.id;
    state.selectedStart = saved.start;
    if (!saved.meetings.some(meeting => Number(meeting.weekday) === weekday(state.selectedDate))) {
      state.selectedDate = addDays(mondayOf(state.selectedDate), Number(item.weekday) - 1);
    }
    upsert(state.classes, existing => existing.active && existing.id === saved.id && item.original &&
      existing.weekday === item.original.weekday && existing.start === item.original.start, saved);
    finishWrite("Class saved.");
  } catch (error) { if (typeof window !== "undefined") window.CrashLog?.record(error);
    if (isSessionError(error)) {
      $("#class-dialog").close();
      handleError(error);
    } else {
      $("#class-error").textContent = error.message;
      $("#class-error").hidden = false;
    }
  } finally {
    state.pending = false;
    $("#save-class-button").disabled = false;
    $("#save-class-button").textContent = "Save class";
  }
});

$("#archive-class-button").addEventListener("click", async () => {
  const id = $("#class-id").value;
  if (!id || state.pending) return;
  if (!confirm("Archive this class? Its saved lesson logs will remain available on their dates.")) return;
  state.pending = true;
  $("#archive-class-button").disabled = true;
  try {
    const original = JSON.parse($("#class-form").dataset.original);
    const saved = await request("archiveClass", {token: state.token, classId: id, original});
    $("#class-dialog").close();
    state.selectedClassId = "";
    const archived = state.classes.find(item => item.active && item.id === saved.id && item.weekday === original.weekday && item.start === original.start);
    if (archived) Object.assign(archived, {active: false, updatedAt: saved.updatedAt});
    finishWrite("Class archived.");
  } catch (error) { if (typeof window !== "undefined") window.CrashLog?.record(error);
    if (isSessionError(error)) {
      $("#class-dialog").close();
      handleError(error);
    } else {
      $("#class-error").textContent = error.message;
      $("#class-error").hidden = false;
    }
  } finally {
    state.pending = false;
    $("#archive-class-button").disabled = false;
  }
});

$("#roster-check-button").addEventListener("click", checkRosterIds);
$("#roster-check-close").addEventListener("click", () => {
  state.rosterAudit = null;
  renderRosterAudit();
});

$("#add-student-button").addEventListener("click", () => {
  saveChecklistDraft();
  const choice = $("#student-choice");
  choice.replaceChildren();
  const create = document.createElement("option");
  create.value = "new";
  create.textContent = "Create a new student";
  choice.append(create);
  const listed = new Set(checklistRows().map(item => item.studentId));
  state.students.filter(item => !listed.has(item.id))
    .sort((a, b) => a.name.localeCompare(b.name)).forEach(item => {
      const option = document.createElement("option");
      option.value = item.id;
      option.textContent = item.name + " · " + (item.officialGroupId || "Unknown group");
      choice.append(option);
    });
  $("#student-form").reset();
  $("#new-student-fields").hidden = false;
  $("#view-student-profile").hidden = true;
  $("#save-student-button").textContent = "Add to official group";
  $("#student-error").hidden = true;
  $("#student-dialog").showModal();
  $("#student-name").focus();
});
$("#student-choice").addEventListener("change", () => {
  const existing = $("#student-choice").value !== "new";
  $("#new-student-fields").hidden = existing;
  $("#view-student-profile").hidden = !existing;
  const selected = state.students.find(item => item.id === $("#student-choice").value);
  $("#save-student-button").textContent = !existing ? "Add to official group"
    : selected?.officialGroupId === state.selectedClassId ? "Add to group" : "Tag for this meeting";
});
$("#view-student-profile").addEventListener("click", () => {
  const id = $("#student-choice").value;
  if (id === "new") return;
  $("#student-dialog").close();
  openStudentHistory(id);
});
$("#close-student-dialog").addEventListener("click", () => $("#student-dialog").close());
$("#cancel-student-dialog").addEventListener("click", () => $("#student-dialog").close());
$("#student-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (state.pending) return;
  const newStudent = $("#student-choice").value === "new";
  const name = $("#student-name").value.trim();
  if (newStudent && !name) {
    $("#student-error").textContent = "Enter the student's name.";
    $("#student-error").hidden = false;
    return;
  }
  state.pending = true;
  $("#save-student-button").disabled = true;
  $("#student-error").hidden = true;
  try {
    if (newStudent) {
      const saved = await request("saveStudent", {token: state.token, student: {name, classId: state.selectedClassId}});
      upsert(state.students, item => item.id === saved.student.id, saved.student);
      applyEnrollment(saved.enrollment);
    } else {
      const studentId = $("#student-choice").value;
      const student = state.students.find(item => item.id === studentId);
      if (!student) throw new Error('Student no longer exists. Reload the dashboard.');
      if (student.officialGroupId === state.selectedClassId) {
        const saved = await request("setEnrollment", {token: state.token, classId: state.selectedClassId,
          studentId: studentId, active: true});
        applyEnrollment(saved);
      } else {
        saveChecklistDraft();
        const rows = checklistRows();
        if (!rows.some(item => item.studentId === studentId)) rows.push({studentId, attendance: "present", participation: 0, note: ""});
        state.checklistDrafts.set(checklistKey(), rows);
      }
    }
    $("#student-dialog").close();
    finishWrite(newStudent ? "Student added to official group." : "Student added to this meeting. Save the checklist to record attendance.");
  } catch (error) { if (typeof window !== "undefined") window.CrashLog?.record(error);
    if (isSessionError(error)) {
      $("#student-dialog").close();
      handleError(error);
    } else {
      $("#student-error").textContent = error.message;
      $("#student-error").hidden = false;
    }
  } finally {
    state.pending = false;
    $("#save-student-button").disabled = false;
  }
});

$("#close-history-dialog").addEventListener("click", () => $("#history-dialog").close());
$("#rename-student-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (state.pending || !state.selectedStudentId) return;
  state.pending = true;
  $("#history-error").hidden = true;
  try {
    const saved = await request("saveStudent", {token: state.token,
      student: {id: state.selectedStudentId, name: $("#rename-student-name").value.trim()}});
    upsert(state.students, item => item.id === saved.student.id, saved.student);
    finishWrite("Student renamed.");
    $("#history-title").textContent = studentName(state.selectedStudentId) + " · history";
  } catch (error) { if (typeof window !== "undefined") window.CrashLog?.record(error);
    if (isSessionError(error)) {
      $("#history-dialog").close();
      handleError(error);
    } else {
      $("#history-error").textContent = error.message;
      $("#history-error").hidden = false;
    }
  } finally {
    state.pending = false;
  }
});
$("#remove-student-button").addEventListener("click", () => archiveStudent(state.selectedStudentId));

async function saveCurrentChecklist() {
  if (state.pending || !state.selectedClassId) return false;
  saveChecklistDraft();
  const key = checklistKey();
  const records = readChecklistForm();
  if (!records.length && !savedChecklist()) return false;
  if (!state.extendedAttendanceReady && records.some(item => item.attendance === "late" || item.attendance === "excused")) {
    setNotice("Update Apps Script before saving Late or Excused attendance.", true);
    return false;
  }
  const checklist = {schemaVersion: 1, classId: state.selectedClassId, date: state.selectedDate,
    revision: savedChecklist()?.revision || "", records};
  state.pending = true;
  state.savingChecklistKey = key;
  $("#save-checklist-button").disabled = true;
  $("#save-checklist-button").textContent = "Saving…";
  $("#checklist-status").textContent = "Saving checklist…";
  $("#checklist-status").classList.remove("error");
  updateTeachingSaveState();
  try {
    const saved = await request("saveChecklist", {token: state.token, checklist});
    applyChecklist(saved);
    if (JSON.stringify(state.checklistDrafts.get(key)) === JSON.stringify(records)) {
      state.checklistDrafts.delete(key);
    }
    state.savingChecklistKey = "";
    finishWrite(state.checklistDrafts.has(key) ? "Checklist saved; newer changes are still unsaved." : "Checklist saved.");
    return true;
  } catch (error) { if (typeof window !== "undefined") window.CrashLog?.record(error);
    if (!state.checklistDrafts.has(key)) state.checklistDrafts.set(key, records);
    if (isSessionError(error)) handleError(error);
    else {
      $("#checklist-status").textContent = error.message;
      $("#checklist-status").classList.add("error");
    }
    return false;
  } finally {
    state.savingChecklistKey = "";
    state.pending = false;
    updateChecklistSaveButton();
    updateTeachingSaveState();
  }
}
$("#checklist-form").addEventListener("submit", event => {
  event.preventDefault();
  return saveCurrentChecklist();
});

$("#lesson-notes").addEventListener("input", () => {
  saveDraft();
  $("#lesson-status").textContent = "Unsaved changes";
  $("#lesson-status").classList.remove("error");
});
LESSON_DETAIL_FIELDS.forEach(key => $("#lesson-" + key).addEventListener("input", () => {
  saveDraft();
  $("#lesson-status").textContent = "Unsaved changes";
}));
$("#lesson-notes").addEventListener("paste", event => {
  event.preventDefault();
  document.execCommand("insertText", false, event.clipboardData.getData("text/plain"));
});
document.querySelectorAll("[data-notes-command]").forEach(button => {
  button.addEventListener("mousedown", event => event.preventDefault());
  button.addEventListener("click", () => {
    $("#lesson-notes").focus();
    const command = button.dataset.notesCommand === "removeList"
      ? document.queryCommandState("insertOrderedList") ? "insertOrderedList"
        : document.queryCommandState("insertUnorderedList") ? "insertUnorderedList" : null
      : button.dataset.notesCommand;
    if (command) {
      document.execCommand("styleWithCSS", false, false);
      document.execCommand(command, false);
    }
    updateNotesFormatting();
    saveDraft();
    $("#lesson-status").textContent = "Unsaved changes";
    $("#lesson-status").classList.remove("error");
  });
});
function updateNotesFormatting() {
  const selection = window.getSelection();
  if (!selection?.anchorNode || !$("#lesson-notes").contains(selection.anchorNode)) return;
  document.querySelectorAll('[data-notes-command="bold"], [data-notes-command="italic"]').forEach(button => {
    button.setAttribute("aria-pressed", String(document.queryCommandState(button.dataset.notesCommand)));
  });
}
document.addEventListener?.("selectionchange", updateNotesFormatting);
document.querySelectorAll('input[name="rating"]').forEach(input => input.addEventListener("change", () => {
  saveDraft();
  $("#lesson-status").textContent = "Unsaved changes";
  $("#lesson-status").classList.remove("error");
}));
document.querySelectorAll('input[name="lesson-type"]').forEach(input => input.addEventListener("change", () => {
  showCustomLessonType(input.value === "__custom");
  if (input.value === "__custom") $("#custom-lesson-type").focus();
  saveDraft();
  $("#lesson-status").textContent = "Unsaved changes";
  $("#lesson-status").classList.remove("error");
}));
$("#custom-lesson-type").addEventListener("input", () => {
  saveDraft();
  $("#lesson-status").textContent = "Unsaved changes";
  $("#lesson-status").classList.remove("error");
});
$("#custom-lesson-status").addEventListener("input", saveDraft);
$("#custom-lesson-status").addEventListener("change", () => globalThis.MprDesk?.statusChanged());
document.querySelectorAll('input[name="lesson-record-status"]').forEach(input => input.addEventListener("change", () => {
  $("#custom-lesson-status-wrap").hidden = input.value !== "__custom";
  if (input.value === "__custom") $("#custom-lesson-status").focus();
  globalThis.MprDesk?.statusChanged();
  saveDraft();
  $("#lesson-status").textContent = "Unsaved changes";
  $("#lesson-status").classList.remove("error");
}));

function focusLessonField(selector) {
  const field = $(selector);
  const section = field.closest?.("details.studio-card");
  if (section) section.open = true;
  field.focus();
}

async function saveCurrentLesson() {
  if (state.pending || !state.selectedClassId) return false;
  const rating = document.querySelector('input[name="rating"]:checked')?.value;
  const lessonType = lessonTypeValue().trim();
  const lessonStatus = lessonStatusValue();
  if (!lessonType) {
    $("#lesson-status").textContent = "Enter a custom lesson type before saving.";
    $("#lesson-status").classList.add("error");
    focusLessonField("#custom-lesson-type");
    return false;
  }
  if (!lessonStatus) {
    setNotice("Enter a custom lesson status before saving.", true);
    focusLessonField("#custom-lesson-status");
    return false;
  }
  saveDraft();
  const key = draftKey();
  let mprSubmission;
  try {
    mprSubmission = globalThis.MprDesk?.prepareInline("lesson|" + key);
  } catch (error) {
    setNotice(error.message, true);
    return false;
  }
  const record = {
    classId: state.selectedClassId,
    date: state.selectedDate,
    notes: readLessonNotes(),
    rating: rating ? Number(rating) : null,
    lessonType,
    lessonStatus,
    ...readLessonDetails()
  };
  const submittedDraft = {notes: record.notes, rating: rating || "", lessonType, lessonStatus, ...readLessonDetails()};
  if (!state.lessonDetailsReady && LESSON_DETAIL_FIELDS.some(key => record[key])) {
    $("#lesson-status").textContent = "Update Apps Script and run setupDashboard before saving lesson details.";
    $("#lesson-status").classList.add("error");
    return false;
  }
  if (record.notes.length > 5000) {
    $("#lesson-status").textContent = "Notes are too long. Shorten them before saving.";
    $("#lesson-status").classList.add("error");
    focusLessonField("#lesson-notes");
    return false;
  }
  state.pending = true;
  state.savingLessonKey = key;
  $("#save-lesson-button").disabled = true;
  $("#save-lesson-button").textContent = "Saving…";
  $("#lesson-status").textContent = "Saving lesson…";
  $("#lesson-status").classList.remove("error");
  updateTeachingSaveState();
  try {
    const saved = await request("saveLog", {token: state.token, log: record});
    upsert(state.logs, item => item.classId === saved.classId && item.date === saved.date, saved);
    if (JSON.stringify(state.drafts.get(key)) === JSON.stringify(submittedDraft)) {
      state.drafts.delete(key);
    }
    state.savingLessonKey = "";
    finishWrite(state.drafts.has(key) ? "Lesson saved; newer changes are still unsaved." : "Lesson saved.");
    if (globalThis.MprDesk && !await globalThis.MprDesk.saveInline("lesson|" + key, mprSubmission)) return false;
    return true;
  } catch (error) { if (typeof window !== "undefined") window.CrashLog?.record(error);
    if (!state.drafts.has(key)) state.drafts.set(key, submittedDraft);
    if (isSessionError(error)) {
      handleError(error);
    } else {
      $("#lesson-status").textContent = error.message;
      $("#lesson-status").classList.add("error");
    }
    return false;
  } finally {
    state.savingLessonKey = "";
    state.pending = false;
    $("#save-lesson-button").disabled = false;
    $("#save-lesson-button").textContent = "Save lesson";
    updateTeachingSaveState();
  }
}
$("#lesson-form").addEventListener("submit", event => {
  event.preventDefault();
  return saveCurrentLesson();
});

async function restoreSession() {
  updateAccess();
  if (!state.token) return;
  setNotice("Restoring your session…");
  try {
    await loadData();
    setNotice("");
  } catch (error) { if (typeof window !== "undefined") window.CrashLog?.record(error);
    if (isSessionError(error)) handleError(error);
    else {
      updateAccess();
      setNotice("You are still signed in, but the dashboard could not refresh. Reload the page to try again.", true);
    }
  }
}




let editingRecord = null;
let archivingRecord = false;
function openRecordDialog(item, archive) {
  if (state.pending) return;
  editingRecord = {...item};
  archivingRecord = archive;
  $("#record-title").textContent = archive ? "Delete lesson record" : "Edit lesson record";
  $("#record-info").textContent = item.className + " · " + formatDate(item.date, {year: "numeric", month: "short", day: "numeric"});
  $("#record-edit-fields").hidden = archive;
  $("#record-archive-fields").hidden = !archive;
  $("#record-reason").required = archive;
  $("#record-reason").value = "";
  $("#record-error").textContent = "";
  $("#record-confirm").textContent = archive ? "Confirm deletion" : "Save changes";
  ["className", "subject", "start", "end", "room", "lessonType", "lessonStatus", "rating", ...LESSON_DETAIL_FIELDS].forEach(key => {
    $("#record-" + key).value = item[key] || (key === "lessonType" ? "Lesson" : key === "lessonStatus" ? "Done" : "");
  });
  showLessonNotes($("#record-notes"), item.notes || "");
  const history = globalThis.MprDesk?.history;
  history?.clear();
  if (!archive) history?.renderInline();
  $("#record-dialog").showModal();
}
$("#record-lessonStatus").addEventListener("change", () => globalThis.MprDesk?.history.statusChanged());
$("#record-cancel").addEventListener("click", () => { if (!state.pending) $("#record-dialog").close(); });
$("#record-dialog").addEventListener("cancel", event => { if (state.pending) event.preventDefault(); });
$("#record-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (state.pending || !editingRecord) return;
  const item = editingRecord;
  const reason = $("#record-reason").value.trim();
  if (archivingRecord && !reason) { $("#record-error").textContent = "Explain why before confirming."; return; }
  const record = {...item};
  ["className", "subject", "start", "end", "room", "lessonType", "lessonStatus", "rating", ...LESSON_DETAIL_FIELDS].forEach(key => { record[key] = $("#record-" + key).value; });
  if (!archivingRecord && !record.lessonStatus.trim()) {
    $("#record-error").textContent = "Enter a lesson status.";
    return;
  }
  if (!archivingRecord && !state.lessonDetailsReady && LESSON_DETAIL_FIELDS.some(key => record[key])) {
    $("#record-error").textContent = "Update Apps Script and run setupDashboard before saving lesson details.";
    return;
  }
  const safe = sanitizeLessonNotes($("#record-notes"));
  record.notes = LESSON_NOTES_HTML_START + safe.innerHTML + "</div>";
  state.pending = true;
  $("#record-confirm").disabled = true;
  $("#record-edit-fields").inert = true;
  try {
    if (archivingRecord) {
      await request("archiveLog", {token: state.token, classId: item.classId, date: item.date, reason});
      state.logs = state.logs.filter(log => !(log.classId === item.classId && log.date === item.date));
      state.drafts.delete(item.classId + "|" + item.date);
    } else {
      const key = "lesson|" + item.classId + "|" + item.date;
      const history = globalThis.MprDesk?.history;
      const note = history?.prepareInline(key);
      const saved = await request("editLog", {token: state.token, log: record});
      upsert(state.logs, log => log.classId === saved.classId && log.date === saved.date, saved);
      editingRecord = saved;
      try { await history?.saveInline(key, note); }
      catch (error) { $("#record-error").textContent = "Lesson changes saved. Retry the MPR note. " + error.message; return; }
    }
    $("#record-dialog").close();
    finishWrite(archivingRecord ? "Lesson moved to ArchivedLessonLogs." : "Lesson record updated.");
  } catch (error) { if (typeof window !== "undefined") window.CrashLog?.record(error); $("#record-error").textContent = error.message; }
  finally { state.pending = false; $("#record-confirm").disabled = false; $("#record-edit-fields").inert = false; }
});


function updateTeachingSaveState() {
  const button = $("#save-all-button");
  const status = $("#save-all-status");
  if (!button || !status) return;
  const lesson = selectedLesson();
  const dirty = globalThis.MprDesk?.dirty(draftKey()) || state.drafts.has(draftKey()) || state.checklistDrafts.has(checklistKey());
  button.disabled = state.pending || state.savingAll || !lesson || Boolean(lesson.archived && !logFor(lesson.id, state.selectedDate) && !savedChecklist());
  $("#studio-save").disabled = button.disabled;
  $("#studio-save").textContent = state.savingAll || state.pending ? "Saving…" : "Save changes";
  button.textContent = state.savingAll || state.pending ? "Saving…" : "Save all · ⌘ / Ctrl S";
  status.textContent = state.savingAll ? "Saving this lesson and attendance…" : state.pending ? "Saving…"
    : !lesson ? "Select a class to begin." : dirty ? "Unsaved changes for this lesson"
    : logFor(lesson.id, state.selectedDate) || savedChecklist() ? "Saved records loaded" : "Not recorded yet";
  status.classList.toggle("has-changes", dirty);
  $("#next-class-button").disabled = state.pending || state.savingAll || !lesson;
  document.querySelectorAll("#class-filters button").forEach(filter => { filter.disabled = state.pending || state.savingAll; });
}

async function saveAllTeachingRecords() {
  if (state.pending || state.savingAll || !selectedLesson()) return;
  // Validate notes first, so an invalid lesson cannot result in an attendance-only save.
  if (!lessonTypeValue().trim() || !lessonStatusValue() || readLessonNotes().length > 5000) {
    await saveCurrentLesson();
    return;
  }
  saveDraft(); saveChecklistDraft();
  const lesson = selectedLesson();
  const saveLesson = !lesson.archived || Boolean(logFor(lesson.id, state.selectedDate));
  const saveAttendance = state.studentsReady && (readChecklistForm().length > 0 || Boolean(savedChecklist())) &&
    (!lesson.archived || Boolean(savedChecklist())) && (!savedChecklist() || state.checklistDrafts.has(checklistKey()));
  state.savingAll = true;
  updateTeachingSaveState();
  let lessonSaved = false;
  try {
    if (saveLesson) {
      if (!await saveCurrentLesson()) return;
      lessonSaved = true;
    }
    if (saveAttendance && !await saveCurrentChecklist()) {
      if (state.token) setNotice((lessonSaved ? "Lesson saved. " : "") + "Attendance was not saved. Your attendance changes are still here; retry Save all.", true);
      return;
    }
    if (state.token) setNotice(globalThis.MprDesk?.dirty(draftKey()) || state.drafts.has(draftKey()) || state.checklistDrafts.has(checklistKey())
      ? "Submitted records saved. Newer changes are still unsaved." : "Lesson and available attendance records saved.");
  } finally {
    state.savingAll = false;
    updateTeachingSaveState();
  }
}

$("#save-all-button").addEventListener("click", saveAllTeachingRecords);
$("#studio-save").addEventListener("click", saveAllTeachingRecords);
$("#next-class-button").addEventListener("click", () => {
  if (state.pending || state.savingAll) return;
  const lessons = filteredLessons(state.selectedDate);
  const index = lessons.findIndex(item => item.id === state.selectedClassId);
  if (!lessons[index + 1]) { setNotice("This is the last class for this day."); return; }
  saveDraft(); saveChecklistDraft();
  state.selectedClassId = lessons[index + 1].id;
  $("#student-search").value = "";
  render();
});
document.querySelectorAll("[data-teaching-jump]").forEach(button => button.addEventListener("click", () => {
  const target = $("#" + button.dataset.teachingJump);
  if (target?.hidden || $("#group-view").hidden) return;
  if (target.tagName === "DETAILS") target.open = true;
  target.scrollIntoView({block: "start"});
}));
document.addEventListener?.("keydown", event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s" && !$("#workspace").hidden && !document.querySelector("dialog[open]")) {
    event.preventDefault(); saveAllTeachingRecords();
  } else if (event.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(event.target.tagName) && !event.target.isContentEditable && !$("#workspace").hidden && !$("#student-panel").hidden && !document.querySelector("dialog[open]")) {
    event.preventDefault(); $("#student-search").focus();
  }
});

if (typeof createMprDesk === "function") globalThis.MprDesk = createMprDesk();
restoreSession();
