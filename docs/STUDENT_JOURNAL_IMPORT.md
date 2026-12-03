# Termbook student import and Uzbek Latin names

Reverse-engineered from the shared school workspace at commit `ac40e649d1418dd79b205c25838946eb2bfed6be`. Reuse the workbook format and import behavior below in the receiving app. Add the Uzbek Latin name step between parsing and roster review. Termbook itself currently saves a student's Cyrillic spelling as supplied, after whitespace cleanup.

## 1. Read the original Excel export

In Termbook, a headteacher opens **Students → Add students → Import from .xls**. With no selected class, **Add students** opens the Excel dialog directly. The browser uses the bundled SheetJS 0.20.3 reader. For another browser app, copy [journal-import.js](termbook/dist/journal-import.js), [roster-input.js](termbook/dist/roster-input.js) and [vendor/sheetjs-0.20.3.min.js](termbook/dist/vendor/sheetjs-0.20.3.min.js) with the same relative layout. Call `await readJournalXls(file)` in a secure browser context. The result is `{classId, yearId, subject, group, teacherName, names, digest}`. Retain `file.name` separately.

| Input | Termbook behavior |
| --- | --- |
| Filename | Case-insensitive `.xls`, at most 240 UTF-16 code units. Reject slashes, backslashes and U+0000–U+001F. Start with grade 1–11 and Latin letter A–L, separated by a hyphen, en dash or space. Follow the class with a hyphen or en dash after any optional group, for example `5-D-Ingliz tili-18.11.2026.xls`, `5-D (2-gruh)-English.xls` or `5-D-2-guruh-English.xls`. The optional group is 1 or 2 and accepts `gruh` or `guruh`. The rest of the filename supplies neither the subject nor the year. |
| File bytes | Require the OLE signature `D0 CF 11 E0 A1 B1 1A E1`. Select the worksheet named exactly `Журнал предмета`. Read as an array with `sheetRows:160, cellHTML:false, cellText:false`. Require a sheet range. Use the end row from `!fullref` or, if absent, `!ref`. Reject a used range ending at row 160 or later. The root quarter-report `.xlsx` is a separate format and lacks this worksheet. |
| A2 | Read the full class and year heading, for example `Класс: 5-D (2-guruh) 2026/2027 учебный год`. Match case-insensitively. Class rules match the filename. The group in parentheses is optional. Both years are four digits starting with 20 and the second year equals the first plus one. Return class ID `5_D`, group `2` or `null`, and year `2026-2027`. The filename class must agree. When a group is recognized in the filename, it must agree as well. A filename with no group can route to a grouped journal. |
| A3 | Require `Предмет:` with a nonempty subject, for example `Предмет: Ingliz tili`. Read the label case-insensitively. |
| A5 | Read an optional `ФИО учителя:` followed by a name, with a case-insensitive label. Missing, empty, formula or differently labeled cells yield `null`. Reject a recognized name longer than 150 UTF-16 code units or with remaining Unicode control characters. |
| B1–B20 | Find the first cell equal to `Фамилия и имя ученика` after whitespace cleanup and lowercasing. The header can move. Reject the file if absent. |
| Rows after the header | Inspect A through the sheet's last used row. Skip a row unless A's underlying value, as trimmed text, consists entirely of ASCII digits. The numeric value must equal the next expected number starting at 1. For numbered rows B must be nonempty text and may not contain a formula. One bad numbered row rejects the file and identifies its worksheet row. |

Read SheetJS cell values from `.v`, trim leading and trailing whitespace, and collapse internal whitespace to one space. Keep the whole name from column B as a single ordered entry. Accept 1–100 students per file and at most 150 UTF-16 code units per cleaned name. A blank separator row is fine. An index of `01` can represent 1, but a gap such as 1 followed by 3 fails. Marks, dates, journal IDs and all columns beyond B play no role. The original reader fingerprints the unchanged file bytes with SHA-256 as 64 lowercase hexadecimal digits.

### Resolve the school destination

Use the signed-in user's school and the academic year selected when the dialog opens. Reject a journal for a different year. The file's class and group determine the destination even when another class is visible.

- Map `Ingliz tili` to `English` case-insensitively. Otherwise require a case-insensitive match against the [Termbook subject catalog](termbook/server/policy.mjs). Derive the subject ID by lowercasing and replacing each run outside `a-z0-9` with a hyphen.
- Only English, Uzbek language, ICT, Computer science, Physical education and Handcraft accept a numbered group. All catalog subjects accept `null`. For a new student, English group 2 gives `groups: {"english":2}`. A whole-class journal gives `groups: {}`.

## 2. Store dual names (`sourceName` and `displayName`) and convert Cyrillic to Uzbek Latin

**This is the receiving app's addition.** The name in the uploaded `.xls` file is the official record, even when written in Russian/Cyrillic or containing an official spelling that differs from what a student prefers to see. To keep future Excel imports from creating duplicate students after a name correction, every imported student is stored with **two name fields**:

- **`sourceName` (official / original name)**: Always saved verbatim from the `.xls` file after whitespace cleanup, whether Cyrillic or Uzbek Latin. It remains immutable as the official reference used for deduplication on future imports.
- **`displayName` (shown name)**: The Uzbek Latin name displayed everywhere in the UI. For Cyrillic entries, it is initialized to the Uzbek Latin transliteration (`suggestUzbekLatin`). For entries already in Uzbek Latin, it is initialized as an independent copy of `sourceName`. Reviewers and staff can edit `displayName` during import or later (e.g., when a student requests a spelling correction) without altering `sourceName`.

Cyrillic can represent Uzbek names or Russian names. Treat it as a writing system signal and preserve the person's name, word order and suffixes. Transliterate into Uzbek Latin. For example, `Иванов Сергей` becomes `Ivanov Sergey`, and `-ович` becomes `-ovich`. Use the exact Latin spelling from the school roster or the student's documents when available. Generic conversion cannot reliably restore an official spelling from Russian text alone. For example, the automatic spelling of `Рахимов` is `Raximov`, but the student's documented spelling could be `Rahimov`.

1. For **every** student entry after parsing, preserve the cleaned Excel value as `sourceName` and initialize an editable `displayName`:
   - If `sourceName` contains Cyrillic, set `displayName` to its Uzbek Latin suggestion (converting Cyrillic letters and retaining any Latin letters for mixed-script entries).
   - If `sourceName` is already in Uzbek Latin, duplicate it into `displayName` so both fields are stored separately from the start.
   Keep word boundaries, hyphens and initials. Apply this step to the student-name column only.
2. Show `sourceName` and the proposed `displayName` side by side for every changed row (and allow editing `displayName` on any row). Let the reviewer accept or correct `displayName` before including the file. Keep unfamiliar Cyrillic letters visible until corrected. Validate the confirmed `displayName` again after expansion, including nonempty text, the 150-unit limit and no remaining Cyrillic letters. A correction updates only the row's `displayName`, keeping `sourceName` intact and keeping the original row in the batch.
3. Run the repeated-name preview on both `sourceName` and the final confirmed `displayName` and recompute it after edits. If conversion gives two rows the same `displayName`, show their `sourceName` values and keep Termbook's explicit namesake confirmation. Against existing active students in the destination class and academic year, match first by **`rosterNameKey(sourceName)` against each existing student's stored `sourceName`** (so editing a student's `displayName` never causes an overlap on a future upload; fall back to `displayName` only for legacy or manually added students without a `sourceName`). An exact `sourceName` match follows the usual skip rule. When no exact `sourceName` match exists but an approximate transliteration or `displayName` comparison suggests a possible match against an existing active student, flag it for review. Let the reviewer exclude a row that represents the same student or keep it as a separate student if it is a namesake. Report review exclusions separately and pass only the included `{sourceName, displayName}` pairs, in worksheet order, for the roster write. If the reviewer excludes every row, show that no rows are selected.
4. Hash only the original workbook bytes. Freeze the confirmed ordered `{sourceName, displayName}` entries with the request UUID on first submission and resend that exact payload on a network retry. An accepted file retains the same file receipt even if its source spelling would later get a different suggestion.

### Reference JavaScript for the suggestion

This local, deterministic starter covers the Uzbek Cyrillic and Russian alphabets. It uses the Uzbek Latin spelling profile in use on 2 December 2026, including `sh`, `ch`, `oʻ` and `gʻ`. Pin this profile in the importer instead of silently changing previously reviewed names when the alphabet changes. The published spelling rules and Cyrillic correspondence table inform the basic mapping. The treatment of Russian-only letters and soft and hard signs below is an import convention for suggested spellings. [Uzbek spelling rules](https://lex.uz/uz/docs/-1625271) · [Cyrillic correspondence table](https://assets.publishing.service.gov.uk/media/636cda6dd3bf7f16466f478f/TABLE_OF_CORRESPONDENCES_FOR_UZBEK_2022_final.pdf) · [Alphabet amendment effective 22 April 2027](https://lex.uz/uz/docs/8548754)

```js
const cyrillic = /\p{Script=Cyrillic}/u;
const latin = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', ё: 'yo', ж: 'j', з: 'z',
  и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 'ts', ч: 'ch',
  ш: 'sh', щ: 'shch', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya',
  ў: 'oʻ', қ: 'q', ғ: 'gʻ', ҳ: 'h',
};
const yeAfter = new Set('аеёиоуыэюяўйъьaeiouy');

function suggestUzbekLatin(name) {
  return name.replace(/\p{L}[\p{L}\p{M}]*/gu, word => {
    if (!cyrillic.test(word)) return word;
    const letters = [...word.normalize('NFC')];
    const lower = letters.map(letter => letter.toLowerCase());
    const allCaps = word === word.toUpperCase() && letters.length > 1;
    return letters.map((letter, index) => {
      const key = lower[index];
      let rendered;
      if (key === 'е') {
        rendered = index === 0 || yeAfter.has(lower[index - 1]) ? 'ye' : 'e';
      } else if (key === 'ъ') {
        rendered = ['е', 'ё', 'ю', 'я'].includes(lower[index + 1]) ? '' : 'ʼ';
      } else if (Object.hasOwn(latin, key)) {
        rendered = latin[key];
      } else {
        return letter;
      }
      if (letter === key || !rendered) return rendered;
      return allCaps ? rendered.toUpperCase() : rendered[0].toUpperCase() + rendered.slice(1);
    }).join('');
  });
}
```

The suggestions use U+02BB in `oʻ` and `gʻ`, and U+02BC for the standalone tutuq sign in names such as `Saʼdulla`. Preserve the punctuation of the verified spelling. To flag possible matches after the usual exact-key check, compare the keys of both suggested spellings after folding straight, curly and modifier apostrophes and the grave accent to a single character. Apply this comparison only within the active destination roster. A possible match remains a review decision.

| Parsed value in B | Expected suggestion |
| --- | --- |
| `Иванов Сергей` | `Ivanov Sergey` |
| `Петрова Ольга` | `Petrova Olga` |
| `Елена Юрьевна` | `Yelena Yuryevna` |
| `Қодиров Шавкат` | `Qodirov Shavkat` |
| `Ўринова Ғунча` | `Oʻrinova Gʻuncha` |
| `Саъдулла Ҳакимов` | `Saʼdulla Hakimov` |
| `Qodirov Азиза` | `Qodirov Aziza` |
| `SHARIPOVA Азиза` | `SHARIPOVA Aziza` |
| `Qodirov Shavkat` | `Qodirov Shavkat` |

## 3. Review the file and save the roster

1. Accept up to 8 files, 2 MiB per file, and 8 MiB overall. Block individual parse or destination failures. After parsing, normalize each full filename with Unicode NFKC and lowercase it. If different digests in the selection share that normalized filename, block those versions. For other same-digest repeats, keep the first and block the later copies. At this point reject a batch over 250 candidate student entries, before looking up saved imports.
2. Call Termbook's equivalent of `POST /api/journal-import-review` with `{yearId, files}`. Each entry carries `filename, classId, subjectId, group, digest, teacherName`. The result for each file is `{classStatus, alreadyImported, previousDigest}` plus `teacherPending` when applicable. Block previously imported content and inactive classes. If a previous receipt lacked teacher metadata, the review can surface a teacher-only update.
3. Show destination, group, subject, teacher, names and count. Warn when an active class already exists, a previous import used the filename with different bytes, another eligible file targets this class, or a file contains repeated names. Preselect files with no warnings. A flagged file requires explicit inclusion. A teacher-only file suppresses the existing-class and prior-filename warnings.
4. Submit the chosen files sequentially in selection order. The Termbook save is `POST /api/students-import-journal`. Send the same file fields plus `yearId`, a random `requestId`, the ordered `{sourceName, displayName}` student entries (preserving both the official Excel spelling and the shown Uzbek Latin name), and `confirmRepeatedNames`. Send `confirmExistingClass` if review found an active class or another eligible file targeted it. For a reused filename, send `confirmExistingFilename: true` and the exact `previousDigest` from review. A changed target or stale digest needs a fresh review. The browser sends JSON with parsed fields. The server checks the signed-in headteacher, writable school, selected year, metadata, names and stored state.
5. Save each file atomically and report its own `count`, `skipped` and `createdClass`, plus an optional `teacherStatus`. A network error or HTTP 401, 403, 428, 429 or 5xx stops the queue, leaving later files pending. Other save errors block that file until reviewed again and allow the loop to continue. After any success, Termbook refreshes the first successful destination.

### Exact Termbook matching and records

```js
const rosterNameKey = name =>
  name.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
```

For an existing class, read the roster revision and take a snapshot of `rosterNameKey(sourceName)` keys from active enrollments in the destination class and academic year (falling back to `rosterNameKey(displayName)` only when an existing record has no `sourceName`, such as manually created students). Compare each incoming student's `rosterNameKey(sourceName)` against that snapshot so future Excel uploads always match on the official original name even after a student's `displayName` has been corrected. Skip every incoming occurrence of a key already in that snapshot and preserve the existing enrollment's groups and edited `displayName`. Create a new UUID for every other occurrence. Keep the snapshot fixed for one file, so confirmed namesakes inside one file each get an identity if the name was absent at the start. A later file starts from the newly saved roster. A name found only in another class, another year or on an archived enrollment creates a new identity. Omitting a student from a later export leaves the enrollment in place. In Termbook's Firestore adapter, hitting 300 rows in the existing-class query returns HTTP 413. The query includes archived rows before filtering to active enrollments.

Create missing classes as active. Class `5_D` has grade 5, class letter D and display name `5 D`. Each added student gets a school-wide identity storing both `sourceName` (immutable official name from the file) and `displayName` (shown Uzbek Latin name, editable later without modifying `sourceName`), an active enrollment for the academic year with revision 1 and per-subject groups, an enrollment-history entry and an audit event. Commit class, student and optional teacher writes, audit and revision updates, import receipt, filename history and limits in the same transaction.

Store the content receipt by file SHA-256 and filename history by SHA-256 of the normalized filename encoded in UTF-8, both within the school and academic year. Retrying the same successful import with matching actor, request ID, teacher and signature returns the stored result. Termbook's signature covers the filename key, class, subject, group and ordered names. A new request for the same digest is blocked, including a renamed copy. If a filename is reused with changed bytes, require explicit acknowledgement of the previous digest. Fresh imports charge every submitted name, including skipped names. Termbook caps each school at 16 files and 400 names per 60-second window, and 100 files and 1,500 names per 24-hour window. Each window begins with its first charged import.

If teacher text is present, Termbook uses the name and subject to find a school account. Its teacher comparison also folds apostrophe variants and applies NFKC. A unique active, approved match can receive the available scope. An unmatched teacher can be recommended for later account creation. The teacher-only replay exception requires the earlier receipt to lack a teacher, the actor and signature to match, and the class to be active. It saves teacher metadata and the updated receipt, with `teacherOnly:true, count:0, skipped:names.length, createdClass:false`. It charges no new roster budget.

Manual paste is a separate flow. `POST /api/students-batch` takes up to 100 newline-separated names, ignores blank lines, creates one identity per accepted line and starts each with empty groups.

## Verification and source

| Original export | Numbered student rows | Rows containing Cyrillic | Heading / first student |
| --- | ---: | ---: | --- |
| 11-A | 14 | 14 | B9 / row 11 |
| 8-E | 14 | 12 | B9 / row 11 |
| 9-D | 16 | 14 | B9 / row 11 |

All three originals routed to group 1 and academic year 2026–2027. The reference code produced Latin suggestions for all 40 rows containing Cyrillic and preserved the other four. Every result was nonempty, within the length limit and free of Cyrillic characters. All nine synthetic mapping examples passed. Official Latin spellings require review against school records.

The synthetic import used binary BIFF8 with `Класс: 5-D (2-guruh) 2026/2027 учебный год` in A2, `Предмет: Ingliz tili` in A3, the heading in B9 and three numbered students beginning in row 11. The unmodified Termbook parser and service preserved the Cyrillic names and created distinct students for equivalent Latin and Cyrillic spellings. A separate synthetic save used the converted strings, required confirmation when two rows produced the same spelling, preserved both namesakes after confirmation, and returned the same result on retry.

The implementation runs through the [browser preview and queue](termbook/dist/cloud.js), [API routes](termbook/server/worker.mjs), [school service](termbook/server/service.mjs), [policy](termbook/server/policy.mjs) and [Firestore adapter](termbook/server/firebase.mjs). The [journal import tests](termbook/tests/journal-import.mjs) and [manual roster tests](termbook/tests/refresh-and-roster.mjs) passed locally.
