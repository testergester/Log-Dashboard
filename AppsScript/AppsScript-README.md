# Apps Script backend

The backend is split across these `.gs` files. Put **all of them in the same Google Apps Script project** as separate script files:

| File | Responsibility |
| --- | --- |
| `AppsScript.gs` | Configuration, setup, and web app entry points |
| `Mpr.gs` | MPR setup, validation and versioned saves |
| `Auth.gs` | Login, logout, and session checks |
| `DashboardData.gs` | Read dashboard data |
| `ClassesAndLogs.gs` | Save classes and lesson logs |
| `Students.gs` | Students and enrollments |
| `StudentIdMigration.gs` | One-time migration of existing student IDs and official groups |
| `Attendance.gs` | Attendance checklists and JSON validation |
| `WeeklyView.gs` | Generated weekly sheet and edit trigger |
| `TimetableImport.gs` | DeepSeek extraction and approved timetable replacement |
| `Sheets.gs` | Sheet setup and row helpers |
| `Validation.gs` | Input, date, and time validation |
| `SecurityAndResponses.gs` | Password hashing and web responses |
| `CrashLogging.gs` | Safe request activity and backend error diagnostics |

Apps Script shares top-level functions across script files in one project, so no imports or build step are needed. After updating the project, run `setupDashboard()` and deploy a new web app version.

## Direct pushes to main

In the release checkout, use Node 24 and npm. Install the test dependencies with `npm ci` and the browser with `npx playwright install chromium`. Run `git config --local core.hooksPath .githooks` once per checkout to enable the release check.

With the commit to publish checked out and a clean tracked working tree, run `git push origin main`. The hook runs the same `npm test` command as GitHub Actions and blocks the push if it fails. If a required check cannot run, get the release owner's explicit approval before shipping with that check outstanding.

## Release verification

Before deploying changes to Apps Script archive or restore behavior, run the [synthetic receipt and retry rehearsal](../tests/manual/restore-receipt.gs). Keep the receipt and row counts from the execution log.

Record the evidence in the final release handoff.

1. **GitHub commit and checks.** From the release checkout, set `release_commit=$(git rev-parse HEAD)` before pushing. After the push, compare it with `git ls-remote origin refs/heads/main`. In GitHub Actions, open **Archive acceptance checks** for that SHA and record the run link, result, and any skipped checks.
2. **Apps Script version.** Open **Deploy → Manage deployments** and select the existing web app. Read the active version and match its URL to the one the dashboard uses. Record the version for a backend deployment, or mark the backend as an existing deployment for a frontend-only release.
3. **Live Pages update.** Check the Pages deployment for the release commit. Then run the comparison below for `index.html` and each changed frontend asset. If a deployment or asset is still pending, report it as pending and check again after publication.
4. **Approved skips.** Record each skipped required check, the reason, and the release owner's explicit approval. Record `None` when all required checks ran. A failed check blocks release.

Verify live files against the committed bytes using a fresh URL. Set `asset` to the path relative to the repository root.

```sh
asset=index.html
(
  download=$(mktemp) || exit 1
  trap 'rm -f "$download"' EXIT
  expected=$(git rev-parse --verify "$release_commit:$asset") || exit 1
  curl -fsSL -H 'Cache-Control: no-cache' \
    "https://testergester.github.io/Log-Dashboard/$asset?release=$release_commit-$(date +%s)" \
    -o "$download" || exit 1
  actual=$(git hash-object --no-filters "$download") || exit 1
  if [ "$actual" = "$expected" ]; then
    printf 'Pages verified: %s matches %s\n' "$asset" "$release_commit"
  else
    printf 'Pages differs: %s does not match %s\n' "$asset" "$release_commit" >&2
    exit 1
  fi
)
```

For browser checks, capture the version, deployment result, or relevant log lines first. Expand to a full page when those details leave the result unclear.

## Timetable import and shifts

Set `DEEPSEEK_API_KEY` in **Project Settings → Script properties**. The importer sends extracted timetable text to DeepSeek when the teacher chooses a file or presses **Read Pasted Schedule**. JSON files already in slot format can go straight to review. PDF and image processing runs in the browser. OCR loads its recognition engine and English, Russian and Uzbek language files from the dashboard on first use.

For an existing dashboard, install the updated script files and run **upgradeTimetableHeaders** to append missing headers in the Timetable tab. Deploy a new version of the existing web app. Google may ask the script owner to authorize external requests. The dashboard uses DeepSeek Flash in non-thinking JSON mode.

**Approve & Save** replaces the active weekly schedule. Existing group IDs are matched by class name or ID. Superseded rows are marked inactive to preserve history and custom sheet columns. The Official Timetable tab is separate from the active weekly schedule.

## Date-range archive

The Archive panel captures Students, Timetable, Logs and MPR in a timestamped tab in the same Sheet. The checkboxes control which records leave active use. Class rows with retained references are made inactive so kept attendance and group memberships remain usable. Official Timetable is saved as contextual information. The standard dashboard WeeklyView is generated from active groups.

Enable **Google Sheets API v4** under **Services → Add a service** in the bound Apps Script project and keep its identifier as `Sheets`. Add `DateRangeArchive.gs` and `ArchiveMprModel.gs`, and update `AppsScript.gs`, `DashboardData.gs`, `ClassesAndLogs.gs`, `Attendance.gs` and `Mpr.gs` from the same release. `ArchiveMprModel.gs` mirrors the website's `mpr-model.js` so archived report totals and reviewed answers use the same calculation. No setup or student migration is needed for this feature. Redeploy the existing web app as a new version, keeping its URL, then publish the website.

Read-only preview and browsing do not create archive tabs. An archive request verifies the saved values before applying the active-row changes in one Sheets API batch. Keep direct Sheet edits out of the short interval while a removal is running. Edits from the dashboard use the same script lock. A pending archive can be resumed with its original selections from **Saved archives**. If the source changed after preview, create a fresh preview. An archive marked complete can be browsed from the dashboard or opened in its Sheet tab.

Use test data to verify **Logs** removal while keeping students and MPR, a partial-month preview, and browsing after completion before running the real archive.

## In-app restore

Deploy the `Restore`, `RestoreStore`, `RestoreRecords` and `RestoreSchedule` script files together with the updated dispatcher, date-range archive and timetable importer. The restore uses the existing Sheets v4 service. The first restorable archive or timetable import creates `Restore History` in the dashboard spreadsheet. This tab contains operation receipts and the verified source data used by restore. The frontend expects the updated backend once it offers Restore or Import history.

**Archive** opens a dedicated dashboard page. Use **Saved archives → Restore records** to restore historical records for all or matched classes, bring back selected students, add earlier timetable slots, or roll back the timetable and selected class rosters. The inclusive **Restore from** and **Restore to** fields limit dated records. A narrowed range includes monthly MPR records only when it covers their whole month. Timetable and roster choices use the archive’s capture date. Older archives and snapshot-only archives can still be browsed.

In **Restore records and selected students**, use a class checkbox to select its students, clear individual checkboxes, then choose an active destination class. The preview lists the resulting student IDs. The group prefix changes and the suffix stays the same. Transfers end any previous active membership on the restore date and start the destination membership that day. The first ID change creates **Student ID Links**, which connects older attendance to the current student ID. For a roster rollback, choose separately whether to keep or end newer memberships in each class.

Use **Browse archive → Students** to select archived students directly under their classes and carry the checked students into restore. A class checkbox selects its entire archived roster, including students outside the search results. The Timetable, Logs and MPR categories also open category-specific restore selections. Logs select each lesson with its associated attendance.

Open **Upload timetable → Import history → Undo import** to review the changes made by a recorded import. Preview and confirm to apply the changes to Google Sheets. A saved receipt makes the same confirmation safe to retry. Where a preview identifies a newer conflicting record, leave that record archived or review the affected Sheet row before creating another preview.

## Assign archived lesson notes

Add [ArchiveNotes.gs](ArchiveNotes.gs) to the bound Apps Script project and deploy it with `AppsScript.gs`, `DashboardData.gs`, `DateRangeArchive.gs`, and `RestoreStore.gs` from the same release. The first assignment creates **Archived Lesson Note Links** using the existing Sheets v4 service. The archive supplies the original notes whenever the dashboard loads.

Open **Archive → Browse archive → Logs → Assign lesson notes** in a complete archive. Set the inclusive date range, select the lessons and destination group, then preview and apply. A later lesson in the destination group shows the assigned notes under **Previous lesson notes** with their original class, date, and title. Return to **Assign lesson notes** to select a new destination or use **Remove link**.

## Monthly Performance Report update

For an existing dashboard, open its Google Sheet and choose **Extensions → Apps Script**.

1. Replace the contents of [AppsScript.gs](AppsScript.gs) and [DashboardData.gs](DashboardData.gs) with the versions from this release.
2. Choose **+ → Script**, name it **Mpr**, and paste [Mpr.gs](Mpr.gs). Save the project.
3. Select **setupMpr** in the function list and click **Run**. It uses the spreadsheet ID already configured by the dashboard and creates the **MprRecords** tab. On a new dashboard installation, the standard **setupDashboard** function also creates this tab.
4. Choose **Deploy → Manage deployments**, edit the existing web app, select **New version**, and click **Deploy**. This preserves the configured web app URL.
5. Reload the dashboard. Open **MPR → Monthly report → Confirm monthly setup** to review each group's category, regular teaching hours, co-teachers and roster figures. In an actual completed lesson, confirm the hours, enter an outcome and choose **Save all**. Reload and check the answer in the monthly report.

The form wording follows the November 2026 MPR receipt. Monthly totals use confirmed sessions in Tashkent time. One normal timetable period initially defaults to one teaching hour, adjustable in setup or for an individual lesson. Record a scheduled ECA or Master Class inside its lesson. Use **Add activity** for a session outside the timetable. Use **Make-up lesson** when a session replaces a missed lesson. Report drafts use the recorded topics and outcomes. Teacher edits are kept separately for each month and field.

## Custom lesson statuses

Replace `ClassesAndLogs.gs` in the bound Apps Script project and deploy a new version of the existing web app. **Lesson status → New input** saves custom labels of up to 60 characters in the existing **Lesson status** column.

## Attendance and lesson tracking update (October 13, 2026)

Update `AppsScript.gs`, `Attendance.gs`, `ClassesAndLogs.gs`, and `DashboardData.gs` together, run `setupDashboard()`, and publish a new version of the existing web app deployment (keep its `/exec` URL). Update the website assets and reload the dashboard afterward. A GitHub push alone does not update the bound Apps Script deployment.

Attendance supports **Present** (green), **Absent** (orange), **Late** (purple), and **Excused** (blue). Present and Late allow participation marks and count as attended. Absent has a −1 point penalty and no participation; Excused has 0 points, no participation, and is excluded from the attendance-rate denominator. Checklist JSON remains schema version 1; existing Present/Absent records need no migration. New options are disabled until the backend advertises support.

Each lesson now has **Unit**, **Lesson title**, **Logs**, and **Notes for next class**. Logs use the existing Notes column and rich-text editor, so old notes remain intact. Setup appends Unit, Lesson title, and Notes for next class in LessonLogs columns M–O. It inserts those columns before the archive metadata in ArchivedLessonLogs, preserving archived records and checked Recover boxes. Setup is safe to repeat. If you have custom columns or mismatched archive headers, align them with the documented schema before setup; header validation stops rather than overwriting them.

The fields are included in drafts, confirmed saves, saved-record edits, previous lesson notes, and analysis. Older API clients that omit the new fields preserve existing values. The website blocks saving nonempty lesson details against an older deployment so they cannot be silently discarded. No student-ID migration is needed for this update.

Classes can meet on several different weekdays, with a separate time and room for each day. The first meeting remains in the existing Timetable columns; additional days are stored in its `Additional meetings JSON` column, which `setupDashboard()` adds. The web dashboard and generated `WeeklyView` expand those meetings while keeping one class ID and one lesson record per class per date.

Lesson notes offer None, Bullet list, and Numbered list controls above the editor. New notes are saved as limited HTML in the existing notes column, and Previous records renders that formatting. Older plain-text notes remain readable without migration.

Sessions now expire 24 hours after sign-in. Existing sessions from older deployments have no expiration metadata and will require one new sign-in after deployment. Sign-out revokes the current session immediately. Run `setupDashboard()` before deploying so all required tabs exist; ordinary dashboard loads no longer create tabs or rebuild the weekly view. Timetable changes still update the weekly view.

After updating the website and backend together, saves update the dashboard from the confirmed response instead of loading every record again. If a checklist was changed in another browser or device, its save is rejected and the user's unsaved edits remain visible until they reload and reconcile them.

Run the local regression checks with the bundled Node.js runtime: `node tests/regression.test.js`.

## Activity and error logging

Both website pages load `crash-log-messages.js` and `crash-log.js` before application code. Settings now opens the activity log: filter errors, expand an entry, refresh, download JSON, or clear the device's logs. Change connection remains available after signing out.

The logger records control interactions, editing activity (without text), validation notices, dialogs and disclosures, confirmation results, keyboard shortcuts, page lifecycle, connectivity, and API starts/successes/failures. Each error retains the preceding 30 steps. Typing is grouped into editing steps instead of recording individual keys. API entries contain action, request ID and duration; browser stacks retain only application filenames and line/column numbers. Unknown error messages are omitted because they may contain personal data. Only exact developer-authored messages in `crash-log-messages.js` are permitted. Typed values, DOM text, record identifiers, request/response bodies, passwords, tokens and full URLs are never passed to the logger.

Logs remain in local browser storage: up to 500 steps and 100 errors per page visit, across the 8 most recent visits, with a 7-day retention window. Cleanup runs on page start and later writes; expired entries are excluded from viewing/export. Each page visit uses its own storage key so simultaneous or duplicated tabs do not overwrite one another. A tab identifier connects steps across navigation. The viewer shows the latest 100 entries; a download contains the full retained log. Clear log also notifies other open tabs to discard their in-memory histories. If storage is blocked/full, the current page retains an in-memory log and the viewer explains this limitation.

Browser activity is not uploaded to Apps Script. Install the updated `AppsScript.gs` and new `CrashLogging.gs` in the bound project and deploy a new web app version to enable backend request logs. This logging-only update needs no spreadsheet migration or `setupDashboard()` rerun. Backend logs use the same request ID as browser API entries, contain safe action/timing metadata, and omit request bodies and dynamic error messages. Backend failures use a sanitized Error object. View logs in Apps Script; full Cloud Logging/Error Reporting access requires a standard Google Cloud project. A diagnostics failure cannot change the normal API result.

No JavaScript logger can reliably capture a browser process crash, abrupt shutdown, or an error before the logger loads. This logger is diagnostic history, not a durable audit trail.

Run `node tests/crash-log.test.js` for privacy, history, duplicate handling, storage failure and backend checks, and `node tests/crash-log-browser.test.js` for the full browser flows (Playwright required). Keep asset query versions and the `dashboard-version` meta tag fresh when publishing changed files.

## Timetable periods and saved records

The dashboard uses the Timetable's current weekday, start and end times for active lesson slots. Saved LessonLogs still supply notes and completion status, but their recorded time cannot move an active lesson into a different period. Archived lessons and the lesson history retain recorded snapshots.

When Timetable contains several rows with the same class ID on different weekdays, lesson and attendance saves select the row for the meeting's actual weekday. Update `ClassesAndLogs.gs` and `Attendance.gs` in the existing Apps Script project, then deploy a new web app version to apply that save correction. The website display correction takes effect separately through GitHub Pages. No timetable or historical record rewrite is needed.

Run `node tests/timetable-records.test.js` and `node tests/timetable-browser.test.js` to check weekday-specific saves and a saved record with an incorrect time.

## Archived students

The trash icon archives a student after confirmation. `setupDashboard()` creates the `ArchivedStudents` sheet; the archive action also creates it if it is missing. Each row keeps the student's full name, their known student IDs as a JSON array, previous group IDs and their roles as JSON, the removal date, and their former official group ID. Students with the same full name remain separate rows. The action removes the student from `Students` and all `ClassStudents` memberships, while saved JSON and legacy attendance records remain unchanged. Archived names remain available when viewing or correcting those saved checklists.

Student archive safety update (14 October 2026): archiving rejects duplicate student IDs (including differences only in surrounding spaces) and IDs already present in the archive or its Student IDs JSON. Existing archive records are never overwritten. New entries are written directly below the last populated archive record, ignoring trailing empty Recover checkboxes that contain FALSE. The script flushes and reads back the archived identity and history before removing the student or memberships. The website checks that the response contains the archived student and no longer lists that ID as active before showing success. If an archive write or verification fails, the source student and memberships remain available. A failure during subsequent deletions can leave a partial removal with the archive retained; review the sheets before retrying an archive conflict.

Replace `Students.gs` in the bound Apps Script project, save it, then **Deploy → Manage deployments → Edit → New version → Deploy** for the existing web app. Deploy the updated website files separately. This change does not require a student ID migration and does not reconstruct previously lost archive rows. If missing students were archived under duplicate IDs, compare saved attendance and spreadsheet version history to identify them before restoring anything. For records apparently missing from the top of the archive, search the entire sheet for `ST-11B-` and check filters and hidden rows.

Run `node tests/student-archive-safety.test.js`, `node tests/regression.test.js` and `node tests/student-recovery.test.js` to verify archive conflicts, prefilled checkboxes, persistence failures, dashboard confirmation, saved attendance and recovery.

To restore students, update `AppsScript.gs`, `Students.gs` and `Sheets.gs` in the spreadsheet's Apps Script project, run `setupDashboard()`, then reload Google Sheets. In `ArchivedStudents`, check the **Recover** boxes in column G and choose **Teaching Dashboard → Recover checked students**. The action restores the original student ID, name and official group, adds memberships in the official and previously enrolled classes, and removes successfully recovered archive rows. Memberships start on the recovery date; saved attendance remains unchanged. Attendance-only groups are not rejoined. Duplicate IDs, invalid archive data, and missing or archived destination classes leave the student checked in the archive, with an explanation in the result dialog. Existing Recover selections survive repeated setup runs. Reload the dashboard afterward. Deploy a new web app version so future dashboard archives include the checkbox.

Run `node tests/student-recovery.test.js` for student recovery, conflict and partial-write rollback checks.

## Official groups and student IDs

In a group record, **Check sheet IDs** reloads the dashboard data and compares that group's `ClassStudents` IDs with the `Students` sheet. In the ID check report, green rows have IDs in both sheets; orange rows are students whose official group is this group but who have no matching `ClassStudents` row; red rows are `ClassStudents` IDs with no matching `Students` row. The attendance list uses green for present and red for absent, independently of the ID check. The check reports IDs and whether memberships are active. It only diagnoses the sheets and does not delete or reconstruct rows. Missing names in the attendance list display their IDs, so orphaned references can be located without guessing. A saved checklist can also retain a former student's ID; that historical row is separate from this two-sheet comparison.

The spreadsheet itself also has **Teaching Dashboard → Check student IDs**. Update `AppsScript.gs` and `Students.gs` in the spreadsheet's bound Apps Script project, save, then reload the Google Sheet to see the menu. The menu compares exact IDs across the entire `Students` and `ClassStudents` sheets, colors populated data rows green when an ID is in both, orange in `Students` when absent from `ClassStudents`, and red in `ClassStudents` when absent from `Students`. A popup reports unique ID counts. Run it again after manual edits to refresh the colors. It changes formatting only; it does not remove rows, add missing students, or modify attendance. This sheet menu uses the saved bound script and does not require a web app deployment.

New students receive an ID such as `ST-8E-th324frf` automatically. The middle part comes from their fixed official group ID, cleaned to uppercase letters, numbers, and hyphens. Adding an existing student from another group tags them for the currently selected meeting only; save that meeting's checklist to record their attendance.

You can also add students directly in the `Students` sheet: enter the name in column B and an existing active official group ID in column D. Leave column A empty. After either field is edited, the sheet's `onEdit` handler fills A with a unique ID, fills C if its timestamp is blank, and adds the student to `ClassStudents`. Pasting several complete rows works the same way. Rows missing a name or valid active group wait until corrected. Running `setupDashboard()` also fills complete rows that were added before this handler was installed.

For an existing spreadsheet, update all `.gs` files, then run `setupDashboard()` and `migrateStudentIds()` in the Apps Script editor **before** deploying the new web app version. The migration chooses each student's oldest enrollment as their official group. It updates all student references in enrollments and attendance, and ends other ongoing class memberships from the migration date. Historical attendance remains in place. A student with no valid group stops the migration before any data is changed; assign that student to their official group and rerun it.

`setupDashboard()` also repairs the old `ClassStudents` column A formula `=REGEXEXTRACT(B2,"^ST-(.*)-\d+$")` where present, replacing its digits-only suffix pattern with one that accepts the new eight-character letter-and-number suffix. It leaves other cells and formulas alone.

`migrateStudentIds()` makes a full Drive copy of the spreadsheet before writing. Its return value and execution log contain the backup URL. If a write fails, restore the original spreadsheet's data from that copy before trying again; the migration blocks a second run while marked `in-progress`. After restoring, delete the `STUDENT_ID_MIGRATION_STATUS` script property, then rerun. Keep the backup until you have checked student histories and guest attendance. Running the migration after a successful completion returns without changing data.

`AppsScript.full-backup.txt` is an unchanged copy of the original, complete script. Keep it outside the Apps Script project while using the split files; adding it alongside them would define every function twice. To restore the original, remove the split `.gs` files from the Apps Script project, create one `AppsScript.gs` file with the backup's contents, then deploy a new web app version.

## Lesson record editing and recovery

Previous records has Edit and Delete buttons. Edit opens recorded class details, times, room, notes, type, status and rating; class ID and lesson date identify the record and stay fixed. Concurrent edits are rejected if the saved timestamp changed. Delete requires a nonempty explanation. It copies the entire LessonLogs row (including extra columns and cell formatting) to ArchivedLessonLogs with Archive reason, Archived at and a Recover checkbox, then removes the original row. Attendance records are retained.

Update all .gs files, run setupDashboard(), deploy a new web app version, and update the website assets. Reload Google Sheets to see Teaching Dashboard → Recover checked lesson logs. Check Recover on the archived rows and use this menu to move them back. Existing class/date records are never overwritten; conflicting rows remain checked in the archive. Reload the dashboard afterward. If you add custom LessonLogs columns after creating the archive, align the archive headers before using it; a header mismatch stops the operation.

Run `node tests/lesson-records.test.js` for archive, recovery, duplicate and edit conflict checks.
