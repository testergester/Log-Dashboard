"use strict";
// Pure aggregation shared by the analysis page and its regression checks.
// Combines DashFirebase daily attendance/participation with Termbook quarter mastery & skill tags.
import {
  DEFAULT_GRADING_POLICY, normalizePolicy, quarterCalculation,
  quarterSummary, skillBreakdown, boundaryProximity,
} from './grading-rules.js';
import { key as encodeKey } from './data-model.js';

export const TeachingAnalysis = (() => {
  const attends = record => record.attendance === "present" || record.attendance === "late";
  const score = record => record.attendance === "absent" ? -1 : record.attendance === "excused" ? 0 : Number(record.participation) || 0;

  function summarize(records) {
    const present = records.filter(r => r.attendance === "present").length;
    const absent = records.filter(r => r.attendance === "absent").length;
    const late = records.filter(r => r.attendance === "late").length;
    const excused = records.filter(r => r.attendance === "excused").length;
    const attended = present + late, expected = attended + absent;
    return {
      count: records.length, present, absent, late, excused, attended, expected,
      attendance: expected ? attended / expected * 100 : null,
      points: records.reduce((sum, r) => sum + score(r), 0),
      positive: records.filter(r => attends(r) && Number(r.participation) > 0).length,
      negative: records.filter(r => attends(r) && Number(r.participation) < 0).length,
      notes: records.filter(r => String(r.note || "").trim()).length,
    };
  }

  function policyFor(gradingSettings, classId) {
    const base = gradingSettings || DEFAULT_GRADING_POLICY;
    const override = classId ? base.classOverrides?.[encodeKey(classId)] : null;
    return normalizePolicy(override ? { ...base, ...override } : base);
  }

  function build(data, filters) {
    const groups = new Set(filters.groups || []);
    const within = r => groups.has(r.classId) && (!filters.start || r.date >= filters.start) && (!filters.end || r.date <= filters.end);
    const identities = new Map();
    (data.archivedStudents || []).forEach(s => (s.ids || [s.id]).concat(s.id).forEach(id => identities.set(id, { ...s, archived: true })));
    (data.students || []).forEach(s => identities.set(s.id, s));
    const canonical = id => identities.get(id)?.id || id;

    // Backend exposes the latest saved checklist; deduplicate defensively by meeting/session/student.
    const unique = new Map();
    (data.studentRecords || []).filter(within).forEach(r => unique.set([r.classId, r.date, r.sessionKey || '', r.studentId].join('|'), r));
    const records = [...unique.values()];
    const ids = new Set(records.map(r => canonical(r.studentId)));
    (data.enrollments || []).filter(e => groups.has(e.classId) &&
      (!filters.end || !e.joinedOn || e.joinedOn <= filters.end) &&
      (!filters.start || !e.leftOn || e.leftOn > filters.start)).forEach(e => ids.add(canonical(e.studentId)));

    // Grading / Termbook context for selected groups & term
    const gradingSettings = data.gradingSettings || DEFAULT_GRADING_POLICY;
    const term = Number(filters.term ?? gradingSettings.currentTerm ?? 1);
    const selectedAssessments = (data.assessments || []).filter(a => groups.has(a.classId) && Number(a.term) === term && a.active !== false);
    const formativeByClass = new Map();
    (data.termFormative || []).filter(tf => groups.has(tf.classId) && Number(tf.term) === term)
      .forEach(tf => formativeByClass.set(tf.classId, tf.scores || {}));

    const students = [...ids].map(id => {
      const history = records.filter(r => canonical(r.studentId) === id).sort((a, b) => b.date.localeCompare(a.date));
      const identity = identities.get(id);
      const primaryClassId = identity?.officialGroupId && groups.has(identity.officialGroupId)
        ? identity.officialGroupId
        : history[0]?.classId || [...groups][0] || '';
      const classAssessments = selectedAssessments.filter(a => a.classId === primaryClassId);
      const classPolicy = policyFor(gradingSettings, primaryClassId);
      const quarter = classAssessments.length
        ? quarterCalculation({
          assessments: classAssessments,
          formative: formativeByClass.get(primaryClassId) || {},
          term,
          studentId: id,
          policy: classPolicy,
        })
        : null;
      const skills = classAssessments.length ? skillBreakdown(classAssessments, id) : [];
      const boundary = quarter?.complete ? boundaryProximity(quarter.rounded, classPolicy) : null;
      return {
        id,
        name: identity?.name || history.find(r => r.studentName)?.studentName || "Unknown student · " + id,
        primaryClassId,
        archived: Boolean(identity?.archived),
        records: history,
        ...summarize(history),
        quarter,
        skills,
        boundary,
      };
    }).sort((a, b) => a.name.localeCompare(b.name));

    const logs = (data.logs || []).filter(within).sort((a, b) => b.date.localeCompare(a.date));
    const days = [...new Set(records.map(r => r.date))].sort().map(date => ({ date, ...summarize(records.filter(r => r.date === date)) }));
    const quarterResults = students.map(s => s.quarter).filter(Boolean);
    const qSummary = quarterResults.length ? quarterSummary(quarterResults) : null;
    const skills = selectedAssessments.length ? skillBreakdown(selectedAssessments) : [];

    // 2x2 PEDTECH Attendance x Mastery quadrant counts
    const quadrants = { attendanceBarrier: 0, skillGap: 0, boundaryWatch: 0, engagementAlert: 0, quality: 0 };
    students.forEach(s => {
      const sig = signal(s);
      if (sig.code === 'attendance-barrier') quadrants.attendanceBarrier++;
      else if (sig.code === 'skill-gap') quadrants.skillGap++;
      else if (sig.code === 'boundary-watch') quadrants.boundaryWatch++;
      else if (sig.code === 'engagement-alert') quadrants.engagementAlert++;
      else if (sig.code === 'quality') quadrants.quality++;
    });

    return {
      students, records, logs, days, ...summarize(records),
      meetings: (data.checklists || []).filter(within).length,
      term,
      quarterSummary: qSummary,
      skills,
      quadrants,
    };
  }

  function signal(student) {
    const lowAttendance = student.attendance !== null && student.attendance < 80;
    const negPoints = student.points < 0;
    const hasAcademic = Boolean(student.quarter || (student.skills && student.skills.length));
    const weakSkill = (student.skills || []).find(sk => sk.percentage !== null && sk.percentage < 60);
    const lowMastery = Boolean((student.quarter?.complete && student.quarter.grade <= 3) || weakSkill);

    if (hasAcademic) {
      if (lowAttendance && (lowMastery || !student.quarter?.complete)) {
        return { label: "Attendance barrier", code: "attendance-barrier", flagged: true };
      }
      if (lowMastery) {
        return { label: weakSkill ? `Skill gap · ${weakSkill.skill}` : "Skill gap", code: "skill-gap", flagged: true };
      }
      if (student.boundary) {
        return { label: `Boundary · ${student.boundary.label}`, code: "boundary-watch", flagged: true };
      }
      if (negPoints) {
        return { label: "Engagement alert", code: "engagement-alert", flagged: true };
      }
      if (student.quarter?.complete && student.quarter.grade >= 4) {
        return { label: `Quality · Grade ${student.quarter.grade}`, code: "quality", flagged: false };
      }
    }

    if (!student.count && !hasAcademic) return { label: "No records", code: "none", flagged: false };
    return {
      label: lowAttendance && negPoints ? "Review attendance & points" : lowAttendance ? "Review attendance" : negPoints ? "Review points" : "No flags",
      code: lowAttendance ? "attendance-barrier" : negPoints ? "engagement-alert" : "on-track",
      flagged: lowAttendance || negPoints,
    };
  }

  return { score, summarize, build, signal };
})();
