const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH });
  try {
    for (const [width, height] of [[1084, 692], [390, 840]]) {
      const page = await browser.newPage({ viewport: { width, height } });
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const actions = [];
      let archive;
      let firstCommit = true;
      let failArchivedNotesRead = false;
      let showLargeNoteSelection = false;
      const archivedNotesError = 'Could not load assigned archive notes. Reload to try again.';
      const classes = [{id: '8A', name: '8A', active: true, weekday: 1, start: '09:00', end: '09:45'},
        {id: 'group-one', name: '10B-1', active: true, weekday: 1, start: '10:00', end: '10:45'},
        {id: 'group-two', name: '10B-1', active: false, weekday: 2, start: '10:00', end: '10:45'}];
      const students = [{id: 's1', name: 'Student One', group: '8A'}, {id: 's2', name: 'Student Two', group: '8A'}];
      const archivedNotes = [
        {id: 'outside', date: '2026-11-01', lessonTitle: 'Introductions', notes: 'Outside the chosen dates.'},
        {id: 'early', date: '2026-11-03', lessonTitle: 'Stories',
          notes: '<div data-lesson-notes-html="1"><b>Notice the opening.</b><script type="text/plain">Ignored fixture</script></div>', nextClassNotes: 'Bring a story.'},
        {id: 'skip', date: '2026-11-12', lessonTitle: 'Independent practice', notes: 'Leave this practice archived.'},
        {id: 'latest', date: '2026-11-30', lessonTitle: 'Letters', nextClassNotes: 'Bring the letters.'},
      ];
      const assignments = new Map();
      await page.clock.setFixedTime(new Date('2026-12-07T03:00:00Z'));
      await page.addInitScript(() => localStorage.setItem('teaching-dashboard-session', 'fixture'));
      await page.route('http://localhost/**', (route) => {
        const file = new URL(route.request().url()).pathname.slice(1) || 'index.html';
        return route.fulfill({ body: fs.readFileSync(path.join(__dirname, '..', file)),
          contentType: file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' : 'application/javascript' });
      });
      await page.route('https://script.google.com/**', async (route) => {
        const request = route.request().postDataJSON();
        actions.push(request);
        let data;
        if (request.action === 'load') {
          data = {classes, logs: [{classId: 'group-one', date: '2026-12-01', notes: 'Group project wrap-up.'}], students: [],
            enrollments: [], checklists: [], studentRecords: [], mprRecords: [],
            archivedLessonNotesError: request.includeArchivedLessonNotes && failArchivedNotesRead ? archivedNotesError : undefined,
            archivedLessonNotes: request.includeArchivedLessonNotes && !failArchivedNotesRead ? archivedNotes.filter(note => assignments.has(note.id)).map(note =>
              ({...note, archiveId: archive.id, classId: assignments.get(note.id), sourceClassName: '10B'})) : undefined,
            archivedMeetings: archive ? [{classId: '8A', date: '2026-11-30', archiveId: archive.id}] : []};
        } else if (request.action === 'archiveBrowse' && !request.id) {
          data = archive ? [archive] : [];
        } else if (request.action === 'archivePreview') {
          data = { id: 'archive-fixture', digest: 'fixture-version', options: request.options,
            counts: {Students: {saved: 1, removed: 0, deactivated: 0}, LessonLogs: {saved: 1, removed: 1, deactivated: 0}},
            students: [{id: 's1', name: 'Student One', group: '8A'}], groups: [{id: '8A', name: '8A'}],
            partialMonths: ['2026-11'], attendanceMarks: 1, retainedMprLessons: 1, studentsNeedingGroup: [],
            problems: [] };
        } else if (request.action === 'archiveCommit') {
          if (firstCommit) {
            firstCommit = false;
            return route.fulfill({json: {ok: false, requestId: request.requestId, error: 'Fixture network interruption'}});
          }
          assert.deepEqual(request.options.remove, ['Logs']);
          data = archive = {id: request.id, digest: request.digest, status: 'Complete', restorable: true,
            options: {...request.options, name: 'November rollover'}, sheet: 'Archive fixture', created: '2026-12-01 08:00:00',
            counts: {Students: {saved: 1, removed: 0, deactivated: 0}, LessonLogs: {saved: 1, removed: 1, deactivated: 0}}};
        } else if (request.action === 'archiveBrowse') {
          const row = request.category === 'Logs'
            ? ['LessonLogs', 'Logs', 'Remove', '2026-11-30', '8A', '2026-11-30', '8A', 'English', '', '', '',
              '<div data-lesson-notes-html="1"><b>Fixture lesson</b></div>']
            : ['Students', 'Students', '', '', 's1', 'Student One'];
          data = {rows: [row], headers: {LessonLogs: ['Class ID', 'Lesson date', 'Class name', 'Subject', '', '', '', 'Notes'],
            Students: ['Student ID', 'Name']}, total: 1};
          if (request.category === 'Students') data.studentGroups = [{id: '8A', name: '8A', students: [
            {id: 's1', name: 'Student One', row}, {id: 's2', name: 'Student Two'},
          ]}, {id: '8B', name: '8B', students: [{id: 's3', name: 'Other student'}]}];
        } else if (request.action === 'restoreArchiveChoices') {
          const old = {id: '8A', name: '8A'};
          data = {name: 'November rollover', from: '2026-11-01', to: '2026-11-30', created: '2026-12-01',
            current: [{id: '9A', name: '9A'}], groups: [old], scheduled: [old],
            students,
            slots: [{id: '2:0', label: '8A Monday 09:00'}],
            meetings: [{id: '["8A","2026-11-30"]', date: '2026-11-30', className: '8A'}], mpr: ['lesson|8A|2026-11-30']};
        } else if (request.action === 'restoreImportHistory') {
          data = [{id: 'import-fixture', created: '2026-12-02', count: 3, undone: false}];
        } else if (request.action === 'restorePreview') {
          const conflict = request.kind === 'Archive' && request.options.mode === 'history' && request.options.meetings === null && !request.options.excluded.length;
          const {mode, students: selected, history} = request.options || {};
          const changes = mode === 'students' ? selected.map(([id, destination]) => {
            const {name} = students.find(student => student.id === id);
            return {action: 'Restore student', tab: 'Students', record: `${name} · ${id} → ${destination}-${id} · ${destination}`};
          }) : [];
          if (mode !== 'students' || history) {
            changes.push({action: 'Restore', tab: 'LessonLogs', record: '8A · 2026-11-30'});
          }
          data = {id: 'restore-fixture', source: request.source, kind: request.kind, options: request.options,
            timestamp: '2026-12-03 08:00:00', digest: 'test-digest', canCommit: !conflict,
            conflicts: conflict ? [{key: 'a-conflict', message: 'This lesson already has a different log.', skippable: true}] : [],
            changes};
        } else if (request.action === 'restoreCommit') {
          assert.equal(request.digest, 'test-digest');
          data = {changed: 1, warning: ''};
        } else if (request.action === 'archiveNoteChoices') {
          assert.equal(request.archiveId, archive.id);
          const notes = archivedNotes.map(note => ({...note, destination: classes.find(group => group.id === assignments.get(note.id))}));
          if (showLargeNoteSelection) notes.push(...Array.from({length: 900}, (_, index) => ({
            id: String(index).padStart(43, '0'), date: '2026-11-10', lessonTitle: `Fixture lesson ${index + 1}`, notes: 'Example note.',
          })));
          const destinations = classes.filter(group => group.active);
          const suggestedDestinationId = destinations.some(group => group.id === 'group-two') ? '' : 'group-one';
          data = {groups: [{id: 'class-b', name: '10B', suggestedDestinationId, notes}], destinations};
        } else if (request.action === 'archiveNotePreview') {
          if (route.request().postData().length > 50000) {
            return route.fulfill({json: {ok: false, error: 'Request is too large.'}});
          }
          const {archiveId, from, to, changes} = request;
          assert.equal(archiveId, archive.id);
          assert.deepEqual({from, to}, {from: '2026-11-03', to: '2026-11-30'});
          assert.deepEqual(changes, assignments.size ? [['early', 'group-two']] : [['early', 'group-one'], ['latest', 'group-one']]);
          const entries = changes.map(([id, destination]) => ({...archivedNotes.find(note => note.id === id),
            classId: 'class-b', className: '10B', destination: classes.find(group => group.id === destination),
            previous: classes.find(group => group.id === assignments.get(id)), status: assignments.has(id) ? 'move' : 'assign'}));
          data = {archiveId, from, to, changes, revision: 'note-preview-fixture', digest: 'confirmed-note-selection', entries};
        } else if (request.action === 'archiveNoteCommit') {
          assert.equal(request.digest, 'confirmed-note-selection');
          request.changes.forEach(([id, destination]) => assignments.set(id, destination));
          classes.find(group => group.id === 'group-two').active = true;
          data = {changed: assignments.size};
        } else {
          throw new Error('Unexpected request ' + request.action);
        }
        await route.fulfill({json: {ok: true, requestId: request.requestId, data}});
      });

      await page.goto('http://localhost/index.html#folio');
      await page.locator('#archive-open').click();
      await page.getByText('No date-range archives yet.').waitFor();
      const dialog = page.getByRole('main', {name: 'Archive'});
      assert.equal(new URL(page.url()).hash, '#archive');
      assert.equal(await page.locator('#dashboard-main').isVisible(), false);
      assert.equal(await page.locator('dialog#archive-dialog').count(), 0);
      await dialog.getByRole('button', {name: 'Create archive'}).click();
      assert.equal(await dialog.getByRole('checkbox', {checked: true}).count(), 0);
      const positions = await dialog.locator('.archive-removal-options label').evaluateAll((labels) =>
        labels.map((label) => {
          const {x, y} = label.getBoundingClientRect();
          return [x, y];
        }));
      assert.equal(positions.length, 4);
      if (width === 1084) assert.equal(new Set(positions.map(([, y]) => y)).size, 1);
      assert.equal(positions[0][1], positions[1][1]);
      assert.ok(positions[0][0] < positions[1][0]);
      await dialog.getByLabel('From', {exact: true}).fill('2026-11-01');
      await dialog.getByLabel('To', {exact: true}).fill('2026-11-30');
      await dialog.getByLabel('Archive name (optional)').fill('November rollover');
      await dialog.getByRole('checkbox', {name: 'Logs', exact: true}).check();
      await dialog.getByRole('button', {name: 'Preview archive'}).click();
      await dialog.getByRole('heading', {name: 'Preview', exact: true}).waitFor();
      assert.equal(actions.some((request) => request.action === 'archiveCommit'), false);
      await dialog.getByRole('checkbox', {name: 'MPR', exact: true}).check();
      assert.equal(await dialog.getByRole('button', {name: 'Archive', exact: true}).isDisabled(), true);
      await dialog.getByRole('checkbox', {name: 'MPR', exact: true}).uncheck();
      await dialog.getByRole('button', {name: 'Preview archive'}).click();
      await dialog.getByRole('button', {name: 'Archive', exact: true}).click();
      await dialog.getByText('Fixture network interruption').waitFor();
      await dialog.getByRole('button', {name: 'Archive', exact: true}).click();
      await dialog.getByText(/Archive complete/).waitFor();
      const commits = actions.filter((request) => request.action === 'archiveCommit');
      assert.equal(commits.length, 2);
      assert.equal(commits[0].id, commits[1].id);
      await dialog.getByRole('button', {name: 'Browse archive'}).click();
      await dialog.locator('summary').filter({hasText: '2026-11-30'}).click();
      await dialog.getByText('Fixture lesson', {exact: true}).waitFor();
      await dialog.getByLabel('Search by date, group or record text').fill('8A');
      await Promise.all([
        page.waitForResponse(response => response.request().postDataJSON()?.query === '8A'),
        dialog.getByRole('button', {name: 'Search', exact: true}).click(),
      ]);
      await dialog.getByRole('button', {name: 'Students', exact: true}).click();
      const groupCheckbox = dialog.getByRole('checkbox', {name: 'Select all students in 8A'});
      await groupCheckbox.check();
      assert.equal(await dialog.getByRole('checkbox', {name: 'Student One · s1'}).isChecked(), true);
      assert.equal(await dialog.getByRole('checkbox', {name: 'Student Two · s2'}).isChecked(), true);
      assert.equal(await dialog.getByRole('checkbox', {name: 'Select all students in 8B'}).isChecked(), false);
      await dialog.getByRole('checkbox', {name: 'Student Two · s2'}).uncheck();
      assert.equal(await groupCheckbox.evaluate(node => node.indeterminate), true);
      await dialog.getByRole('button', {name: 'Restore selected students', exact: true}).click();
      const selectedStudents = page.getByRole('region', {name: 'Restore selected students'});
      await selectedStudents.getByLabel('Restore 8A to', {exact: true}).selectOption('9A');
      assert.equal(await selectedStudents.getByRole('checkbox', {name: 'Student One · s1'}).isChecked(), true);
      assert.equal(await selectedStudents.getByRole('checkbox', {name: 'Student Two · s2'}).isChecked(), false);
      await selectedStudents.getByRole('button', {name: 'Preview restore'}).click();
      await selectedStudents.getByRole('button', {name: 'Confirm restore'}).waitFor();
      assert.deepEqual(actions.filter(req => req.action === 'restorePreview').at(-1).options.students, [['s1', '9A']]);
      assert.equal(actions.filter(req => req.action === 'restorePreview').at(-1).options.history, false);
      await selectedStudents.getByText('Students · 1 restore student', {exact: true}).click();
      assert.deepEqual(await selectedStudents.getByRole('listitem').allTextContents(), [
        'Restore student · Student One · s1 → 9A-s1 · 9A',
      ]);
      await dialog.getByRole('button', {name: 'Back to Students'}).click();
      assert.equal(await dialog.getByRole('checkbox', {name: 'Student One · s1'}).isChecked(), true);
      await dialog.getByRole('button', {name: 'Logs', exact: true}).click();
      await dialog.getByRole('button', {name: 'Select logs to restore'}).click();
      const scopedLogs = page.getByRole('region', {name: 'Restore logs and attendance'});
      await scopedLogs.getByRole('checkbox', {name: '2026-11-30 · 8A'}).check();
      await scopedLogs.getByRole('button', {name: 'Preview restore'}).click();
      await scopedLogs.getByRole('button', {name: 'Confirm restore'}).waitFor();
      assert.deepEqual(actions.filter(req => req.action === 'restorePreview').at(-1).options.meetings, ['["8A","2026-11-30"]']);
      assert.deepEqual(actions.filter(req => req.action === 'restorePreview').at(-1).options.mpr, []);
      await dialog.getByRole('button', {name: 'MPR', exact: true}).click();
      await dialog.getByRole('button', {name: 'Select MPR to restore'}).click();
      const scopedMpr = page.getByRole('region', {name: 'Restore MPR records'});
      await scopedMpr.getByRole('checkbox', {name: 'lesson|8A|2026-11-30'}).check();
      await scopedMpr.getByRole('button', {name: 'Preview restore'}).click();
      await scopedMpr.getByRole('button', {name: 'Confirm restore'}).waitFor();
      assert.deepEqual(actions.filter(req => req.action === 'restorePreview').at(-1).options.meetings, []);
      await dialog.getByRole('button', {name: 'Timetable', exact: true}).click();
      await dialog.getByRole('button', {name: 'Select timetable to restore'}).click();
      const scopedTimetable = page.getByRole('region', {name: 'Restore timetable slots'});
      await scopedTimetable.getByRole('checkbox', {name: '8A Monday 09:00'}).check();
      await scopedTimetable.getByRole('button', {name: 'Preview restore'}).click();
      await scopedTimetable.getByRole('button', {name: 'Confirm restore'}).waitFor();
      assert.deepEqual(actions.filter(req => req.action === 'restorePreview').at(-1).options.slots, ['2:0']);
      assert.equal(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth), true);
      await dialog.getByRole('button', {name: 'Saved archives'}).click();
      await dialog.getByRole('button', {name: 'Restore records'}).click();
      const restore = page.getByRole('region', {name: 'Restore records'});
      const mode = restore.getByLabel('Restore option');
      await mode.waitFor();
      assert.deepEqual(await mode.locator('option').evaluateAll(options => options.map(option => option.value)),
        ['history', 'current', 'students', 'slots', 'rollback']);
      const previewRestore = () => restore.getByRole('button', {name: 'Preview restore'}).click();
      await previewRestore();
      await restore.getByText(/different log/).waitFor();
      assert.equal(await restore.getByRole('button', {name: 'Confirm restore'}).count(), 0);
      await restore.getByRole('button', {name: 'Leave archived'}).click();
      await restore.getByRole('button', {name: 'Confirm restore'}).waitFor();
      assert.deepEqual(actions.filter(req => req.action === 'restorePreview').at(-1).options.excluded, ['a-conflict']);
      await mode.selectOption('current');
      await restore.getByLabel('8A', {exact: true}).selectOption('9A');
      await previewRestore();
      await restore.getByRole('button', {name: 'Confirm restore'}).waitFor();
      assert.deepEqual(actions.filter(req => req.action === 'restorePreview').at(-1).options.mapped, [['8A', '9A']]);
      await mode.selectOption('students');
      await restore.getByLabel('Restore 8A to', {exact: true}).selectOption('9A');
      const allStudents = restore.getByRole('checkbox', {name: 'Select all students in 8A'});
      await allStudents.check();
      await restore.getByRole('checkbox', {name: 'Student Two · s2'}).uncheck();
      assert.equal(await allStudents.evaluate(node => node.indeterminate), true);
      await restore.getByLabel('Restore from', {exact: true}).fill('2026-11-10');
      await restore.getByLabel('Restore to', {exact: true}).fill('2026-11-20');
      await previewRestore();
      await restore.getByRole('button', {name: 'Confirm restore'}).waitFor();
      assert.deepEqual(actions.filter(req => req.action === 'restorePreview').at(-1).options.students, [['s1', '9A']]);
      assert.deepEqual(actions.filter(req => req.action === 'restorePreview').at(-1).options.from, '2026-11-10');
      assert.deepEqual(actions.filter(req => req.action === 'restorePreview').at(-1).options.to, '2026-11-20');
      await mode.selectOption('slots');
      await restore.getByRole('checkbox', {name: '8A Monday 09:00'}).check();
      await previewRestore();
      await restore.getByRole('button', {name: 'Confirm restore'}).waitFor();
      assert.deepEqual(actions.filter(req => req.action === 'restorePreview').at(-1).options.slots, ['2:0']);
      await mode.selectOption('rollback');
      await restore.getByLabel('8A', {exact: true}).selectOption('replace');
      await previewRestore();
      await restore.getByRole('button', {name: 'Confirm restore'}).waitFor();
      assert.deepEqual(actions.filter(req => req.action === 'restorePreview').at(-1).options.rosters, [['8A', 'replace']]);
      assert.equal(actions.filter(req => req.action === 'restoreCommit').length, 0);
      assert.equal(await restore.evaluate(node => node.scrollWidth <= node.clientWidth), true);
      await restore.getByRole('button', {name: 'Confirm restore'}).click();
      await restore.getByRole('heading', {name: 'Restore complete'}).waitFor();
      await dialog.getByRole('link', {name: 'Back to dashboard'}).click();
      await page.locator('#dashboard-main').waitFor();
      assert.equal(new URL(page.url()).hash, '#folio');
      await page.getByRole('button', {name: 'Upload timetable'}).click();
      await page.getByRole('button', {name: 'Import history'}).click();
      const history = page.getByRole('dialog', {name: 'Timetable import history'});
      await history.getByRole('button', {name: 'Undo import'}).click();
      await history.getByRole('button', {name: 'Confirm restore'}).click();
      await history.getByRole('heading', {name: 'Restore complete'}).waitFor();
      assert.deepEqual(actions.filter(req => req.action === 'restoreCommit').map(req => req.kind), ['Archive', 'Import']);
      await page.keyboard.press('Escape');
      await page.locator('#archive-open').click();
      await dialog.getByRole('button', {name: 'Browse archive'}).click();
      if (width === 1084) {
        showLargeNoteSelection = true;
        await dialog.getByRole('button', {name: 'Assign lesson notes'}).click();
        const all = dialog.getByRole('checkbox', {name: 'Select all notes in 10B · class-b'});
        await all.check();
        await dialog.getByRole('button', {name: 'Preview assignment'}).click();
        await dialog.getByText(/shorten the date range or select fewer notes/i).waitFor();
        assert.equal(await all.isChecked(), true);
        assert.equal(actions.some(req => req.action === 'archiveNotePreview'), false);
        showLargeNoteSelection = false;
        await dialog.getByRole('button', {name: 'Back to Logs'}).click();
      }
      await dialog.getByRole('button', {name: 'Assign lesson notes'}).click();
      await dialog.getByLabel('From', {exact: true}).fill('2026-11-03');
      await dialog.getByLabel('To', {exact: true}).fill('2026-11-30');
      assert.equal(await dialog.getByRole('checkbox', {name: /Introductions/}).count(), 0);
      const archivedStory = dialog.locator('.archive-note-choice').filter({hasText: '2026-11-03 · Stories'});
      await archivedStory.getByText('Read note', {exact: true}).click();
      await archivedStory.getByText('Notice the opening.').waitFor();
      await archivedStory.getByText('Bring a story.').waitFor();
      const allNotes = dialog.getByRole('checkbox', {name: 'Select all notes in 10B · class-b'});
      await allNotes.check();
      await dialog.getByRole('checkbox', {name: '2026-11-12 · Independent practice'}).uncheck();
      assert.equal(await allNotes.evaluate(input => input.indeterminate), true);
      const destination = dialog.getByLabel('Assign 10B · class-b to', {exact: true});
      assert.equal(await destination.inputValue(), 'group-one');
      await destination.selectOption('8A');
      await destination.selectOption('group-one');
      await dialog.getByRole('button', {name: 'Preview assignment'}).click();
      const notePreview = dialog.getByRole('region', {name: 'Preview note assignment'});
      await notePreview.getByText('10B · class-b → 10B-1 · group-one', {exact: true}).first().waitFor();
      await notePreview.getByText('2026-11-03 · Stories').waitFor();
      await notePreview.getByText('2026-11-30 · Letters').waitFor();
      assert.equal(await notePreview.getByText(/Independent practice/).count(), 0);
      assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), true);
      assert.equal(actions.some(req => req.action === 'archiveNoteCommit'), false);
      await notePreview.getByRole('button', {name: 'Apply assignment'}).click();
      await dialog.getByText('Lesson note assignments saved.').waitFor();
      await archivedStory.getByText('Assigned to 10B-1 · group-one', {exact: true}).waitFor();
      await archivedStory.getByRole('checkbox').check();
      await destination.selectOption('group-two');
      await dialog.getByRole('button', {name: 'Preview assignment'}).click();
      await notePreview.getByText('10B · class-b → 10B-1 · group-two', {exact: true}).waitFor();
      await notePreview.getByText('Move from 10B-1 · group-one to 10B-1 · group-two', {exact: true}).waitFor();
      await dialog.getByRole('link', {name: 'Back to dashboard'}).click();
      await page.reload();
      await page.locator('.schedule-card').filter({hasText: '10B-1'}).click();
      if (width < 700) await page.getByRole('button', {name: 'Previous lesson', exact: true}).click();
      else await page.locator('#previous-records > summary').press('Enter');
      const previous = page.locator('#previous-notes-list');
      assert.deepEqual(await previous.locator('article').evaluateAll(entries => entries.map(entry => entry.textContent.includes('Group project wrap-up.')
        ? 'group' : entry.textContent.includes('Bring the letters.') ? 'letters' : entry.textContent.includes('Notice the opening.') ? 'stories' : 'unknown')),
      ['group', 'letters', 'stories']);
      const stories = previous.locator('article').filter({hasText: 'Notice the opening.'});
      await stories.getByText('Archived from 10B', {exact: true}).waitFor();
      await stories.getByText(/Nov 3, 2026/).waitFor();
      await stories.getByText('Bring a story.').waitFor();
      assert.equal(await stories.getByRole('button').count(), 0);
      await stories.locator('strong').filter({hasText: 'Notice the opening.'}).waitFor();
      assert.equal(await stories.locator('script').count(), 0);
      for (let day = 0; day < 7; day++) await page.locator('#previous-date').click();
      await page.locator('.schedule-card').filter({hasText: '10B-1'}).click();
      assert.equal(await previous.locator('article').count(), 1);
      assert.equal(await previous.getByText('Bring the letters.').count(), 0);

      failArchivedNotesRead = true;
      await page.reload();
      await page.locator('.schedule-card').filter({hasText: '10B-1'}).click();
      if (width < 700) await page.getByRole('button', {name: 'Previous lesson', exact: true}).click();
      else await page.locator('#previous-records > summary').press('Enter');
      await previous.getByText('Group project wrap-up.').waitFor();
      await previous.getByText(archivedNotesError).waitFor();
      assert.equal(await previous.getByText('Bring the letters.').count(), 0);
      assert.equal(await page.locator('#global-notice').isVisible(), false);
      await page.locator('#archive-open').click();
      await dialog.getByRole('button', {name: 'Browse archive'}).click();
      await dialog.getByText(archivedNotesError).waitFor();
      await dialog.getByRole('button', {name: 'Assign lesson notes'}).waitFor();
      await dialog.getByRole('button', {name: 'Select logs to restore'}).waitFor();
      await dialog.getByRole('button', {name: 'Students', exact: true}).click();
      await dialog.getByRole('checkbox', {name: 'Select all students in 8A'}).waitFor();
      assert.equal(await dialog.getByText(archivedNotesError).isVisible(), false);
      await dialog.getByRole('link', {name: 'Back to dashboard'}).click();

      failArchivedNotesRead = false;
      await page.reload();
      await page.locator('.schedule-card').filter({hasText: '10B-1'}).click();
      if (width < 700) await page.getByRole('button', {name: 'Previous lesson', exact: true}).click();
      else await page.locator('#previous-records > summary').press('Enter');
      await previous.getByText('Bring the letters.').waitFor();
      assert.equal(await previous.getByText(archivedNotesError).count(), 0);
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log('Archive, date-range restore, import undo and assigned notes passed at desktop and mobile widths.');
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
