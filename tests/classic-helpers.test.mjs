import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  addDays,
  canonicalTime,
  markReason,
  markScore,
  minutes,
  mondayOf,
  pointLabel,
  weekday,
} from '../src/classic/date-time.js';
import { compareStudentSheetIds } from '../src/classic/attendance-view.js';
import { validateDrafts } from '../src/new-ui/timetable-import-helpers.js';

test('date-time helpers handle Tashkent-safe calendar arithmetic and AM/PM times', () => {
  assert.equal(addDays('2026-03-31', 1), '2026-04-01');
  assert.equal(addDays('2026-01-01', -1), '2025-12-31');
  assert.equal(weekday('2026-05-04'), 1); // Monday
  assert.equal(weekday('2026-05-10'), 7); // Sunday
  assert.equal(mondayOf('2026-05-07'), '2026-05-04');
  assert.equal(mondayOf('2026-05-10'), '2026-05-04');

  assert.equal(minutes('08:30'), 510);
  assert.equal(canonicalTime('8:05'), '08:05');
  assert.equal(canonicalTime('1:15 PM'), '13:15');
  assert.equal(canonicalTime('12:00 AM'), '00:00');
  assert.equal(canonicalTime('12:30 PM'), '12:30');
  assert.equal(canonicalTime('invalid'), 'invalid');

  assert.equal(markScore({ attendance: 'absent', participation: 1 }), -1);
  assert.equal(markScore({ attendance: 'excused', participation: 1 }), 0);
  assert.equal(markScore({ attendance: 'present', participation: 1 }), 1);
  assert.equal(markReason({ attendance: 'absent', participation: 0 }), 'Absent −1');
  assert.equal(markReason({ attendance: 'excused', participation: 0 }), 'Excused 0');
  assert.equal(markReason({ attendance: 'late', participation: 1 }), 'Late · Participation +1');
  assert.equal(markReason({ attendance: 'present', participation: -1 }), 'Present · Noise −1');
  assert.equal(markReason({ attendance: 'present', participation: 0 }), 'Present 0');
  assert.equal(pointLabel(1), '1 point');
  assert.equal(pointLabel(-1), '-1 point');
  assert.equal(pointLabel(0), '0 points');
  assert.equal(pointLabel(3), '3 points');
});

test('compareStudentSheetIds classifies enrollment-only, student-only, and matched IDs', () => {
  const students = [
    { id: 's1', name: 'Ali', officialGroupId: 'g1' },
    { id: 's2', name: 'Bek', officialGroupId: 'g1' },
    { id: 's3', name: 'Other', officialGroupId: 'g2' },
  ];
  const enrollments = [
    { classId: 'g1', studentId: 's1', active: true },
    { classId: 'g1', studentId: 'orphan', active: false },
  ];
  const rows = compareStudentSheetIds(students, enrollments, 'g1');
  assert.deepEqual(
    rows.map(r => [r.id, r.status, r.activeEnrollmentCount]),
    [
      ['orphan', 'enrollment-only', 0],
      ['s2', 'student-only', 0],
      ['s1', 'matched', 1],
    ]
  );
});

test('validateDrafts accepts multi-slot same-weekday drafts and rejects overlaps or collisions', () => {
  const activeClasses = [
    { id: '10A', name: '10A', active: true, meetings: [{ weekday: 1, start: '08:00', end: '08:45' }] },
  ];
  const allClasses = [
    ...activeClasses,
    { id: '9Z', name: '9Z', active: false, meetings: [] },
  ];

  // Double period on the same weekday for one class is valid.
  const validMultiSlot = validateDrafts([
    {
      included: true,
      name: '11B',
      subject: 'Math',
      targetMode: 'create',
      requestedId: '11B',
      meetings: [
        { weekday: 1, start: '09:00', end: '09:45' },
        { weekday: 1, start: '09:55', end: '10:40' },
      ],
    },
  ], activeClasses, allClasses);
  assert.equal(validMultiSlot.ok, true);

  // Overlapping slots within the same imported class are rejected.
  const overlapSelf = validateDrafts([
    {
      included: true,
      name: '11B',
      subject: 'Math',
      targetMode: 'create',
      requestedId: '11B',
      meetings: [
        { weekday: 1, start: '09:00', end: '09:45' },
        { weekday: 1, start: '09:30', end: '10:15' },
      ],
    },
  ], activeClasses, allClasses);
  assert.equal(overlapSelf.ok, false);
  assert.match(overlapSelf.error, /overlaps/i);

  // Archived ID collision is rejected with clear guidance.
  const archivedCollision = validateDrafts([
    {
      included: true,
      name: '9Z',
      subject: 'Physics',
      targetMode: 'create',
      requestedId: '9Z',
      meetings: [{ weekday: 2, start: '10:00', end: '10:45' }],
    },
  ], activeClasses, allClasses);
  assert.equal(archivedCollision.ok, false);
  assert.match(archivedCollision.error, /archived class/i);

  // Updating an existing class replaces its old meetings rather than colliding with itself.
  const updateSelf = validateDrafts([
    {
      included: true,
      name: '10A',
      subject: 'English',
      targetMode: 'update',
      targetClassId: '10A',
      meetings: [{ weekday: 1, start: '08:00', end: '08:45' }],
    },
  ], activeClasses, allClasses);
  assert.equal(updateSelf.ok, true);
});

test('all icon and svgIcon names referenced in src/new-ui exist in design-system icons', () => {
  const iconsSource = fs.readFileSync(path.resolve('src/design-system/icons.jsx'), 'utf8');
  const figmaBlock = iconsSource.match(/export const figmaIcons = \{([\s\S]*?)\};/)?.[1] || '';
  const pathsBlock = iconsSource.match(/const paths = \{([\s\S]*?)\n\};/)?.[1] || '';
  const validIcons = new Set([
    ...[...figmaBlock.matchAll(/\b([A-Za-z0-9_]+)\s*(?::|,)/g)].map((m) => m[1]),
    ...[...pathsBlock.matchAll(/^\s*([A-Za-z0-9_]+)\s*:/gm)].map((m) => m[1]),
  ]);
  assert.ok(validIcons.has('document'), 'document icon must be registered');
  assert.ok(validIcons.has('archive'), 'archive icon must be registered');

  const uiDir = path.resolve('src/new-ui');
  const jsxFiles = fs.readdirSync(uiDir).filter((f) => f.endsWith('.jsx'));
  for (const file of jsxFiles) {
    const src = fs.readFileSync(path.join(uiDir, file), 'utf8');
    for (const m of src.matchAll(/\b(?:svgIcon|icon)="([A-Za-z0-9_]+)"/g)) {
      assert.ok(validIcons.has(m[1]), `${file}: unknown icon "${m[1]}"`);
    }
  }
});
