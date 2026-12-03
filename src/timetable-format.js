// Treat model output as untrusted suggestions. Only these fields reach the editor.
const VALID_ACTIVITY = new Set(['regular', 'eca', 'master_class', 'fakultativ']);
export function normalizeActivityType(raw, name = '', subject = '') {
  const s = String(raw || '').trim().toLowerCase();
  if (VALID_ACTIVITY.has(s)) return s;
  if (/master\s*class|\bmc\b/i.test(s) || /\b(mc|master\s*class)\b/i.test(name + ' ' + subject)) return 'master_class';
  if (/\beca\b|extra[\s-]*curricular/i.test(s) || /\beca\b|extra[\s-]*curricular/i.test(name + ' ' + subject)) return 'eca';
  if (/fakultativ|elective/i.test(s) || /fakultativ/i.test(name + ' ' + subject)) return 'fakultativ';
  return 'regular';
}
function toMin(t) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(t || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
function mergeSameDayMeetings(meetings, allowCrossShift = false) {
  const byDayOrder = [];
  const groups = new Map();
  for (const m of meetings) {
    if (!m.weekday) { byDayOrder.push({ single: { ...m } }); continue; }
    if (!groups.has(m.weekday)) {
      const list = [];
      groups.set(m.weekday, list);
      byDayOrder.push({ list });
    }
    groups.get(m.weekday).push({ ...m });
  }
  const out = [];
  for (const entry of byDayOrder) {
    if (entry.single) { out.push(entry.single); continue; }
    const daySlots = entry.list.sort((a, b) => String(a.start).localeCompare(String(b.start)));
    const merged = [];
    for (const m of daySlots) {
      const prev = merged.at(-1);
      if (!prev) { merged.push(m); continue; }
      const prevEnd = toMin(prev.end);
      const curStart = toMin(m.start);
      const sameOrAdjacent = allowCrossShift ||
        (prev.start === m.start && prev.end === m.end) ||
        (prevEnd !== null && curStart !== null && curStart - prevEnd <= 15);
      if (sameOrAdjacent) {
        if (m.start && (!prev.start || m.start < prev.start)) prev.start = m.start;
        if (m.end && (!prev.end || m.end > prev.end)) prev.end = m.end;
        if (!prev.room && m.room) prev.room = m.room;
      } else {
        merged.push(m);
      }
    }
    out.push(...merged);
  }
  return out;
}
const WEEKDAY_NAMES = {
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
  sun: 7, sunday: 7,
};
function normalizeWeekday(raw) {
  const num = Number(raw);
  if (Number.isInteger(num) && num >= 1 && num <= 7) return num;
  const key = String(raw || '').trim().toLowerCase();
  return WEEKDAY_NAMES[key] || 0;
}
function normalizeClock(raw) {
  const s = String(raw || '').trim().replace('.', ':');
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s);
  if (!m) return s.slice(0, 5);
  return m[1].padStart(2, '0') + ':' + m[2];
}
export function extractionDraft(value, options = {}) {
  const root = value?.classes ? value : (value?.timetable?.classes ? value.timetable : value);
  if(!root || !Array.isArray(root.classes) || root.classes.length>100) throw new Error('DeepSeek returned an invalid timetable. Try a clearer image.');
  const mergeMode = options.mergeMode || 'activities'; // 'all' | 'none' | 'activities'
  const field=(s,max=120)=>typeof s==='string'?s.trim().slice(0,max):'';
  const rawClasses = root.classes.length > 1
    ? root.classes.filter(c => c && Array.isArray(c.meetings) && c.meetings.length > 0)
    : root.classes;
  if (!rawClasses.length) throw new Error('A class has an invalid meeting list. Try a clearer image.');
  const classes=rawClasses.map(c=>{
    if(!c || !Array.isArray(c.meetings)||!c.meetings.length||c.meetings.length>50) throw new Error('A class has an invalid meeting list. Try a clearer image.');
    const name=field(c.name)||field(c.groupId,80),subject=field(c.subject);
    const activityType=normalizeActivityType(c.activityType,name,subject);
    const rawMeetings=c.meetings.map(m=>({weekday:normalizeWeekday(m?.weekday),start:normalizeClock(m?.start),end:normalizeClock(m?.end),room:field(m?.room)}));
    const shouldMerge = mergeMode === 'all' || (mergeMode === 'activities' && (activityType==='eca'||activityType==='master_class'));
    const meetings = mergeMode === 'none'
      ? rawMeetings
      : mergeSameDayMeetings(rawMeetings, shouldMerge);
    const explicitSub = Number(c.subgroup) === 1 || Number(c.subgroup) === 2 ? Number(c.subgroup) : null;
    const parsedSub = activityType === 'regular' ? parseTimetableLabel(name || field(c.groupId, 80)).subgroup : null;
    const subgroup = explicitSub ?? parsedSub;
    return {requestedId:field(c.groupId,80)||name,name,subject,activityType,...(subgroup?{subgroup}:{}),meetings};
  });
  return {classes,warnings:Array.isArray(root.warnings)?root.warnings.slice(0,30).map(w=>field(w,500)).filter(Boolean):[]};
}
export function importClasses(drafts) {
  return drafts.map(c=>{
    const activityType=normalizeActivityType(c.activityType,c.name,c.subject);
    const list=mergeSameDayMeetings(c.meetings||[], activityType==='eca'||activityType==='master_class');
    const [first,...rest]=list;
    if(!first)throw new Error('Each class needs a meeting.');
    const subgroup=c.subgroup===1||c.subgroup===2?c.subgroup:null;
    return {
      ...(c.id?{id:c.id}:{requestedId:c.requestedId}),
      name:c.name,
      subject:c.subject,
      ...(activityType!=='regular'?{activityType}:{}),
      ...(subgroup?{subgroup}:{}),
      ...first,
      meetings:rest,
    };
  });
}

/**
 * Parses timetable class labels such as "9D-1", "9 D (1-guruh)", "9D Group 2", "11A-1", "8E"
 * into a canonical base class (classId "9_D", className "9 D") and optional subgroup (1 or 2).
 */
export function parseTimetableLabel(rawLabel) {
  const cleaned = String(rawLabel || '').trim().replace(/\s+/gu, ' ');
  const m = /^(?:grade\s+)?(1[01]|[1-9])\s*[-– _]?\s*([A-L])(?:\s*(?:[-–]\s*([12])|\(\s*([12])\s*(?:-\s*(?:gruh|guruh|group))?\s*\)|(?:group|gruh|guruh)\s*([12])))?$/iu.exec(cleaned);
  if (!m) {
    return {
      raw: cleaned,
      isStandardClass: false,
      baseClassId: '',
      baseClassName: cleaned,
      subgroup: null,
    };
  }
  const grade = Number(m[1]);
  const letter = m[2].toUpperCase();
  const groupRaw = m[3] || m[4] || m[5] || null;
  return {
    raw: cleaned,
    isStandardClass: true,
    baseClassId: `${grade}_${letter}`,
    baseClassName: `${grade} ${letter}`,
    subgroup: groupRaw ? Number(groupRaw) : null,
  };
}

/**
 * Matches extracted timetable drafts against existing active classes:
 * - If only one subgroup (e.g. 9D-1) appears for base class 9 D and an active "9 D" exists,
 *   defaults to updating that existing class's schedule while keeping students & records intact.
 * - If BOTH 9D-1 and 9D-2 appear in the same timetable, keeps them separate (9 D · Group 1 / Group 2)
 *   so their meetings never collide on the same weekday.
 * - For brand-new standard classes (e.g. 9B-1), defaults to canonical ID "9_B" and name "9 B"
 *   with subgroup: 1 so later .xls journal imports automatically match the same class.
 */
export function matchTimetableDraftsToClasses(drafts = [], existingClasses = []) {
  const active = (existingClasses || []).filter(c => c && c.active !== false);
  const compact = s => String(s || '').trim().toLowerCase().replace(/[\s_-]+/g, '');

  const parsedList = drafts.map(d => {
    const label = d.name || d.requestedId || '';
    const parsed = d.activityType && d.activityType !== 'regular'
      ? { raw: label, isStandardClass: false, baseClassId: '', baseClassName: label, subgroup: null }
      : parseTimetableLabel(label);
    return { draft: d, parsed };
  });

  // Count distinct subgroups per base class in this timetable batch
  const subgroupsByBase = new Map();
  for (const { parsed } of parsedList) {
    if (!parsed.isStandardClass) continue;
    if (!subgroupsByBase.has(parsed.baseClassId)) subgroupsByBase.set(parsed.baseClassId, new Set());
    subgroupsByBase.get(parsed.baseClassId).add(parsed.subgroup ?? 0);
  }

  return parsedList.map(({ draft, parsed }) => {
    const hasBothSubgroups = parsed.isStandardClass && (subgroupsByBase.get(parsed.baseClassId)?.size || 0) > 1;

    let matchedExisting = null;
    if (!hasBothSubgroups) {
      if (parsed.isStandardClass) {
        const target = compact(parsed.baseClassId);
        matchedExisting = active.find(c => compact(c.id) === target || compact(c.name) === target) || null;
      } else {
        const target = compact(draft.name || draft.requestedId);
        if (target) matchedExisting = active.find(c => compact(c.id) === target || compact(c.name) === target) || null;
      }
    }

    if (matchedExisting) {
      return {
        ...draft,
        targetMode: 'update',
        targetClassId: matchedExisting.id,
        requestedId: matchedExisting.id,
        name: matchedExisting.name,
        subgroup: parsed.subgroup,
        matchedExistingName: matchedExisting.name,
      };
    }

    if (parsed.isStandardClass && hasBothSubgroups && parsed.subgroup) {
      return {
        ...draft,
        targetMode: 'create',
        targetClassId: '',
        requestedId: `${parsed.baseClassId}_g${parsed.subgroup}`,
        name: `${parsed.baseClassName} · Group ${parsed.subgroup}`,
        subgroup: parsed.subgroup,
        matchedExistingName: '',
      };
    }

    if (parsed.isStandardClass) {
      return {
        ...draft,
        targetMode: 'create',
        targetClassId: '',
        requestedId: parsed.baseClassId,
        name: parsed.baseClassName,
        subgroup: parsed.subgroup,
        matchedExistingName: '',
      };
    }

    return {
      ...draft,
      targetMode: 'create',
      targetClassId: '',
      subgroup: null,
      matchedExistingName: '',
    };
  });
}
