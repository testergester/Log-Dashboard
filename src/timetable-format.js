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
 * - Merges duplicate extracted rows that refer to the same class/subgroup so they never collide.
 * - Matches against existing active classes by canonical ID, name, or parsed grade+letter+subgroup
 *   (e.g., existing "9B-1", "9_B", or "9_B_g1" all match incoming "9B-1" / "9 B" Group 1).
 * - If BOTH Group 1 and Group 2 appear for the same base class, keeps them separate
 *   (9 D · Group 1 / Group 2) while still matching any existing subgroup classes cleanly.
 */
export function matchTimetableDraftsToClasses(drafts = [], existingClasses = []) {
  const active = (existingClasses || []).filter(c => c && c.active !== false);
  const compact = s => String(s || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  const activeById = new Map(active.map(c => [c.id, c]));

  const parseExisting = (c) => {
    const type = c.activityType || 'regular';
    const rawLabel = c.name || c.id || '';
    if (type !== 'regular') {
      return {
        cls: c,
        activityType: type,
        isStandardClass: false,
        baseClassId: '',
        subgroup: null,
        idKey: compact(c.id),
        nameKey: compact(c.name),
      };
    }
    const pName = parseTimetableLabel(c.name || '');
    const pId = parseTimetableLabel(c.id || '');
    const p = pName.isStandardClass ? pName : pId;
    const explicitSub = c.subgroup === 1 || c.subgroup === 2 ? c.subgroup : null;
    const idSubMatch = /_g([12])$/i.exec(String(c.id || ''));
    const sub = explicitSub ?? p.subgroup ?? (idSubMatch ? Number(idSubMatch[1]) : null);
    return {
      cls: c,
      activityType: 'regular',
      isStandardClass: p.isStandardClass,
      baseClassId: p.baseClassId,
      subgroup: sub,
      idKey: compact(c.id),
      nameKey: compact(c.name),
    };
  };

  const existingMeta = active.map(parseExisting);

  const initialParsed = (drafts || []).map(d => {
    const label = d.name || d.requestedId || '';
    const actType = d.activityType || 'regular';
    const parsed = actType !== 'regular'
      ? { raw: label, isStandardClass: false, baseClassId: '', baseClassName: label, subgroup: null }
      : parseTimetableLabel(label);
    const sub = d.subgroup === 1 || d.subgroup === 2 ? d.subgroup : parsed.subgroup;
    return { draft: d, activityType: actType, parsed: { ...parsed, subgroup: sub } };
  });

  // Merge duplicate extracted rows that target the same class + subgroup (or same non-regular activity)
  const merged = [];
  const mergedByKey = new Map();
  for (const item of initialParsed) {
    const mergeKey = item.parsed.isStandardClass
      ? `std|${item.parsed.baseClassId}|${item.parsed.subgroup ?? ''}`
      : `act|${item.activityType}|${compact(item.draft.name || item.draft.requestedId)}`;
    const prev = mergedByKey.get(mergeKey);
    if (prev) {
      const seenSlots = new Set((prev.draft.meetings || []).map(m => `${m.weekday}|${m.start}|${m.end}`));
      const combined = [...(prev.draft.meetings || [])];
      for (const m of item.draft.meetings || []) {
        const sk = `${m.weekday}|${m.start}|${m.end}`;
        if (!seenSlots.has(sk)) {
          seenSlots.add(sk);
          combined.push(m);
        }
      }
      prev.draft = {
        ...prev.draft,
        subject: prev.draft.subject || item.draft.subject,
        meetings: combined.sort((a, b) => a.weekday - b.weekday || String(a.start).localeCompare(String(b.start))),
      };
    } else {
      const copy = { ...item, draft: { ...item.draft, meetings: [...(item.draft.meetings || [])] } };
      mergedByKey.set(mergeKey, copy);
      merged.push(copy);
    }
  }

  // Only treat as split-subgroup batch when BOTH Group 1 and Group 2 appear for the same base class
  const subgroupsByBase = new Map();
  for (const { parsed } of merged) {
    if (!parsed.isStandardClass || !parsed.subgroup) continue;
    if (!subgroupsByBase.has(parsed.baseClassId)) subgroupsByBase.set(parsed.baseClassId, new Set());
    subgroupsByBase.get(parsed.baseClassId).add(parsed.subgroup);
  }

  const claimedExisting = new Set();
  const pickUnclaimed = (predicate) => {
    const found = existingMeta.find(e => !claimedExisting.has(e.cls.id) && predicate(e));
    if (found) claimedExisting.add(found.cls.id);
    return found?.cls || null;
  };

  return merged.map(({ draft, activityType, parsed }) => {
    const subs = subgroupsByBase.get(parsed.baseClassId);
    const hasBothSubgroups = parsed.isStandardClass && Boolean(subs && subs.has(1) && subs.has(2));

    let matchedExisting = null;
    if (parsed.isStandardClass) {
      const targetBase = compact(parsed.baseClassId);
      const preferredId = hasBothSubgroups && parsed.subgroup
        ? `${parsed.baseClassId}_g${parsed.subgroup}`
        : parsed.baseClassId;

      // 1. Exact ID match
      matchedExisting = pickUnclaimed(e => e.cls.id === preferredId || e.cls.id === draft.requestedId);
      // 2. Same base class + exact same subgroup (works even when both Group 1 & Group 2 are present)
      if (!matchedExisting && parsed.subgroup) {
        matchedExisting = pickUnclaimed(e => e.isStandardClass && e.baseClassId === parsed.baseClassId && e.subgroup === parsed.subgroup);
      }
      // 3. Single-subgroup or whole-class match against any unclaimed existing class with the same base class
      if (!matchedExisting && !hasBothSubgroups) {
        matchedExisting = pickUnclaimed(
          e =>
            (e.isStandardClass && e.baseClassId === parsed.baseClassId) ||
            e.idKey === targetBase ||
            e.nameKey === targetBase
        );
      }
    } else {
      const target = compact(draft.name || draft.requestedId);
      if (target) {
        matchedExisting = pickUnclaimed(e => e.idKey === target || e.nameKey === target);
      }
      if (!matchedExisting && activityType !== 'regular') {
        const sameType = existingMeta.filter(e => !claimedExisting.has(e.cls.id) && e.activityType === activityType);
        if (sameType.length === 1) {
          claimedExisting.add(sameType[0].cls.id);
          matchedExisting = sameType[0].cls;
        }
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
      // Safety net: if canonical ID already exists and is unclaimed, switch to update instead of colliding
      const exactCollision = activeById.get(parsed.baseClassId);
      if (exactCollision && !claimedExisting.has(exactCollision.id)) {
        claimedExisting.add(exactCollision.id);
        return {
          ...draft,
          targetMode: 'update',
          targetClassId: exactCollision.id,
          requestedId: exactCollision.id,
          name: exactCollision.name,
          subgroup: parsed.subgroup,
          matchedExistingName: exactCollision.name,
        };
      }
      const fallbackId = exactCollision && parsed.subgroup
        ? `${parsed.baseClassId}_g${parsed.subgroup}`
        : parsed.baseClassId;
      return {
        ...draft,
        targetMode: 'create',
        targetClassId: '',
        requestedId: fallbackId,
        name: exactCollision && parsed.subgroup ? `${parsed.baseClassName} · Group ${parsed.subgroup}` : parsed.baseClassName,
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
