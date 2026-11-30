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
      const classes = [{id: '8A', name: '8A', active: true, weekday: 1, start: '09:00', end: '09:45'}];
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
          data = {classes, logs: [], students: [], enrollments: [], checklists: [], studentRecords: [], mprRecords: [],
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
          data = archive = {id: request.id, digest: request.digest, status: 'Complete',
            options: {...request.options, name: 'November rollover'}, sheet: 'Archive fixture', created: '2026-12-01 08:00:00',
            counts: {Students: {saved: 1, removed: 0, deactivated: 0}, LessonLogs: {saved: 1, removed: 1, deactivated: 0}}};
        } else if (request.action === 'archiveBrowse') {
          const row = request.category === 'Logs'
            ? ['LessonLogs', 'Logs', 'Remove', '2026-11-30', '8A', '2026-11-30', '8A', 'English', '', '', '',
              '<div data-lesson-notes-html="1"><b>Fixture lesson</b></div>']
            : ['Students', 'Students', '', '', 's1', 'Student One'];
          data = {rows: [row], headers: {LessonLogs: ['Class ID', 'Lesson date', 'Class name', 'Subject', '', '', '', 'Notes'],
            Students: ['Student ID', 'Name']}, total: 1};
        } else {
          throw new Error('Unexpected request ' + request.action);
        }
        await route.fulfill({json: {ok: true, requestId: request.requestId, data}});
      });

      await page.goto('http://localhost/index.html#folio');
      await page.locator('#archive-open').click();
      await page.getByText('No date-range archives yet.').waitFor();
      const dialog = page.getByRole('dialog', {name: 'Archive'});
      await dialog.getByRole('button', {name: 'Create archive'}).click();
      assert.equal(await dialog.getByRole('checkbox', {checked: true}).count(), 0);
      const padding = await dialog.evaluate((node) => {
        const style = getComputedStyle(node);
        return [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft];
      });
      assert.deepEqual(padding, ['12px', '12px', '12px', '12px']);
      const positions = await dialog.locator('.archive-removal-options label').evaluateAll((labels) =>
        labels.map((label) => {
          const {x, y} = label.getBoundingClientRect();
          return [x, y];
        }));
      assert.equal(positions.length, 4);
      assert.equal(new Set(positions.map(([, y]) => y)).size, width === 1084 ? 1 : 2);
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
      await dialog.getByRole('button', {name: 'Search', exact: true}).click();
      await page.waitForResponse((response) => response.request().postDataJSON()?.query === '8A');
      await dialog.getByRole('button', {name: 'Students', exact: true}).click();
      await dialog.getByText(/Student One/).first().waitFor();
      await dialog.locator('summary').click();
      await dialog.getByText('Student One', {exact: true}).waitFor();
      assert.equal(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth), true);
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log('Archive preview, retry, browsing, search and mobile layout passed.');
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
