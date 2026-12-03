const RESTORE_HISTORY = 'Restore History';
const RESTORE_COLUMNS = ['Operation ID', 'Type', 'Status', 'Details', 'Data'];

function restoreService_() {
  if (typeof Sheets === 'undefined') throw new Error('Enable the Google Sheets advanced service to use restore history.');
}

function restoreText_(value) {
  return {userEnteredValue: {stringValue: String(value)}};
}

function restoreObject_(object) {
  return JSON.stringify(object, function(_key, value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    const ordered = Object.create(null);
    Object.keys(value).sort().forEach(function(key) { ordered[key] = value[key]; });
    return ordered;
  });
}

function restoreHash_(value) {
  return archiveHash_(restoreObject_(value));
}

function restoreHistory_(book) {
  // SpreadsheetApp may still cache its earlier view after an advanced-service
  // write. Read both the receipt and its payload through the Sheets API.
  let result;
  try {
    result = Sheets.Spreadsheets.get(book.getId(), {
      ranges: ["'" + RESTORE_HISTORY + "'!A1:D"],
      fields: 'sheets(properties(sheetId,gridProperties(rowCount)),data(rowData(values(formattedValue))))',
    }).sheets?.[0];
  } catch (error) {
    if (!book.getSheetByName(RESTORE_HISTORY) && /unable to parse range|no grid with id/i.test(String(error.message))) {
      return {sheetId: null, maxRows: 0, last: 0, entries: []};
    }
    throw error;
  }
  const values = result?.data?.[0]?.rowData || [];
  const headers = (values[0]?.values || []).map(function(cell) { return cell.formattedValue || ''; });
  if (!result || JSON.stringify(headers) !== JSON.stringify(RESTORE_COLUMNS.slice(0, 4))) {
    throw new Error('Restore History has unexpected headers.');
  }
  const sheetId = result.properties.sheetId;
  const entries = values.slice(1).flatMap(function(item, index) {
    const row = (item.values || []).map(function(cell) { return cell.formattedValue || ''; });
    return row[0] ? [Object.assign(JSON.parse(row[3]), {
      id: row[0], kind: row[1], status: row[2], row: index + 2, sheetId: sheetId,
    })] : [];
  });
  const last = entries.reduce(function(tail, entry) { return Math.max(tail, entry.row + entry.chunks - 1); }, 1);
  return {sheetId: sheetId, maxRows: result.properties.gridProperties.rowCount, last: last, entries: entries};
}

function restorePayload_(book, entry) {
  return restoreDecode_(entry, Sheets.Spreadsheets.Values.get(book.getId(), restorePayloadRange_(entry), {valueRenderOption: 'UNFORMATTED_VALUE'}));
}

function restorePayloadRange_(entry) {
  return "'" + RESTORE_HISTORY + "'!E" + entry.row + ':E' + (entry.row + entry.chunks - 1);
}

function restoreDecode_(entry, result) {
  const encoded = (result?.values || []).flat().join('');
  if (archiveHash_(encoded) !== entry.hash) throw new Error('The saved restore data could not be verified.');
  return JSON.parse(Utilities.ungzip(Utilities.newBlob(Utilities.base64DecodeWebSafe(encoded), 'application/x-gzip'))
    .getDataAsString('UTF-8'));
}

function restoreGridWrite_(sheetId, row, column, rows, fields) {
  return {updateCells: {
    start: {sheetId: sheetId, rowIndex: row - 1, columnIndex: column - 1},
    rows: rows.map(function(cells) { return {values: cells}; }),
    fields: fields || 'userEnteredValue',
  }};
}

function restoreAddRows_(sheetId, available, last) {
  return last > available ? [{appendDimension: {
    sheetId: sheetId, dimension: 'ROWS', length: last - available,
  }}] : [];
}

function restoreJournalWrite_(book, id, kind, status, details, payload, history) {
  history = history || restoreHistory_(book);
  const requests = [];
  let sheetId, row, available;
  if (history.sheetId !== null) {
    sheetId = history.sheetId;
    row = history.last + 1;
    available = history.maxRows;
  } else {
    const existing = new Set(book.getSheets().map(function(sheet) { return sheet.getSheetId(); }));
    sheetId = 1;
    while (existing.has(sheetId)) sheetId++;
    row = 2;
    available = 50;
    requests.push({addSheet: {properties: {
      sheetId: sheetId, title: RESTORE_HISTORY,
      gridProperties: {rowCount: available, columnCount: 5, frozenRowCount: 1},
    }}});
    requests.push(restoreGridWrite_(sheetId, 1, 1, [RESTORE_COLUMNS.map(restoreText_)]));
  }
  const encoded = Utilities.base64EncodeWebSafe(Utilities.gzip(
    Utilities.newBlob(restoreObject_(payload), 'application/json', 'restore.json')
  ).getBytes());
  const chunks = encoded.match(/.{1,35000}/g);
  const metadata = Object.assign({}, details, {chunks: chunks.length, hash: archiveHash_(encoded)});
  const rows = chunks.map(function(chunk, index) {
    return (index ? ['', '', '', ''] : [id, kind, status, restoreObject_(metadata)])
      .concat([chunk]).map(restoreText_);
  });
  requests.push.apply(requests, restoreAddRows_(sheetId, available, row + rows.length - 1));
  requests.push(restoreGridWrite_(sheetId, row, 1, rows));
  return requests;
}

function restoreStage_(book, id, kind, details, payload) {
  const history = restoreHistory_(book);
  let entry = history.entries.find(function(item) { return item.kind === kind && item.id === id; });
  if (!entry) {
    Sheets.Spreadsheets.batchUpdate({requests: restoreJournalWrite_(book, id, kind, 'Prepared', details, payload, history)}, book.getId());
    entry = restoreHistory_(book).entries.find(function(item) { return item.kind === kind && item.id === id; });
  }
  if (!entry) throw new Error('The original restore data was written but its receipt could not be read.');
  if (restoreHash_(restorePayload_(book, entry)) !== restoreHash_(payload)) {
    throw new Error('The original restore data changed. Start a new preview.');
  }
  return entry;
}

function restoreCompleteEntry_(entry) {
  return restoreGridWrite_(entry.sheetId, entry.row, 3, [[restoreText_('Complete')]]);
}

function restoreTable_(book, name) {
  return restoreTables_(book, [name])[name] || null;
}

function restoreTables_(book, names) {
  const sheets = new Map();
  const ranges = [];
  names.forEach(function(name) {
    const sheet = book.getSheetByName(name);
    if (!sheet) return;
    const height = sheet.getLastRow(), width = sheet.getLastColumn();
    if (!height || !width) return;
    sheets.set(sheet.getSheetId(), {sheet: sheet, height: height, width: width});
    const escaped = "'" + name.replace(/'/g, "''") + "'";
    ranges.push(escaped + '!A1:' + archiveColumn_(width) + height);
  });
  if (!ranges.length) return {};
  const response = Sheets.Spreadsheets.get(book.getId(), {
    ranges: ranges,
    fields: 'sheets(properties(sheetId),data(rowData(values(userEnteredValue,userEnteredFormat(numberFormat),textFormatRuns))))',
  });
  const tables = {};
  (response.sheets || []).forEach(function(result) {
    const sheetId = result.properties.sheetId;
    const {sheet, height, width} = sheets.get(sheetId);
    const name = sheet.getName();
    const range = sheet.getRange(1, 1, height, width);
    const display = range.getDisplayValues();
    const dates = [DASHBOARD.logs, DASHBOARD.checklists, DASHBOARD.studentRecords].includes(name) ? [1]
      : name === DASHBOARD.enrollments ? [2, 3] : [];
    if (dates.length) {
      const raw = range.getValues();
      display.slice(1).forEach(function(row, index) {
        dates.forEach(function(column) { row[column] = sheetDate_(raw[index + 1][column]) || row[column]; });
      });
    }
    const grid = result.data?.[0]?.rowData || [];
    const relative = range.getFormulasR1C1();
    tables[name] = {
      sheetId: sheetId, width: width, maxRows: sheet.getMaxRows(), height: height, headers: display[0],
      rows: display.slice(1).flatMap(function(row, index) {
        const cells = grid[index + 1]?.values || [];
        const values = Array.from({length: width}, function(_, col) { return restoreGridCell_(cells[col]); });
        return row.some(Boolean) || values.some(function(cell) { return cell.userEnteredValue; })
          ? [{row: index + 2, display: row, cells: values, formulas: relative[index + 1] || []}] : [];
      }),
    };
  });
  return tables;
}

function restoreTableHash_(table) {
  return restoreHash_([table.sheetId, table.headers, table.rows.map(function(row) { return [row.row, row.cells]; })]);
}

function restoreGridCell_(cell) {
  const value = {};
  if (cell?.userEnteredValue && Object.keys(cell.userEnteredValue).length) value.userEnteredValue = cell.userEnteredValue;
  if (cell?.userEnteredFormat?.numberFormat?.type) value.userEnteredFormat = {numberFormat: cell.userEnteredFormat.numberFormat};
  if (cell?.textFormatRuns?.length) value.textFormatRuns = cell.textFormatRuns;
  return value;
}

function restoreTableWrites_(table, writes) {
  if (!writes.length) return [];
  const last = Math.max.apply(null, writes.map(function(write) { return write.row; }));
  const requests = restoreAddRows_(table.sheetId, table.maxRows, last);
  const fields = 'userEnteredValue,userEnteredFormat.numberFormat,textFormatRuns';
  writes.forEach(function(write) {
    const cells = write.cells.slice().sort(function(a, b) { return a[0] - b[0]; });
    let start, group = [];
    cells.forEach(function(item) {
      if (group.length && item[0] !== start + group.length) {
        requests.push(restoreGridWrite_(table.sheetId, write.row, start + 1, [group], fields));
        group = [];
      }
      if (!group.length) start = item[0];
      group.push(item[1]);
    });
    if (group.length) requests.push(restoreGridWrite_(table.sheetId, write.row, start + 1, [group], fields));
  });
  return requests;
}

function verifyRestoreWrites_(book, tables, writes) {
  if (!writes.size) return;
  const expected = new Map();
  const ranges = Array.from(writes, function(item) {
    const [name, changes] = item;
    const table = tables[name];
    expected.set(table.sheetId, changes);
    return "'" + name.replace(/'/g, "''") + "'!A1:" + archiveColumn_(table.width) + Math.max.apply(null,
      changes.map(function(change) { return change.row; }));
  });
  const results = Sheets.Spreadsheets.get(book.getId(), {
    ranges: ranges, fields: 'sheets(properties(sheetId),data(rowData(values(userEnteredValue))))',
  }).sheets || [];
  results.forEach(function(result) {
    const changes = expected.get(result.properties.sheetId);
    if (!changes) return;
    const rows = result.data?.[0]?.rowData || [];
    if (changes.some(function(change) {
      return change.cells.some(function(item) {
        return restoreRowHash_([rows[change.row - 1]?.values?.[item[0]]]) !== restoreRowHash_([item[1]]);
      });
    })) throw new Error('Restored cells differ from the expected values.');
    expected.delete(result.properties.sheetId);
  });
  if (expected.size) throw new Error('A restored tab could not be verified.');
}

function restoreCell_(value) {
  if (value === '' || value == null) return {};
  if (typeof value === 'boolean') return {userEnteredValue: {boolValue: value}};
  if (typeof value === 'number') return {userEnteredValue: {numberValue: value}};
  return restoreText_(value);
}

function restoreEntered_(cell) {
  return cell?.userEnteredValue || {};
}

function restoreRowHash_(cells) {
  const values = cells.map(restoreEntered_);
  while (values.length && !Object.keys(values[values.length - 1]).length) values.pop();
  return archiveHash_(values);
}

function restoreReorder_(snapshot, live, cells) {
  const columns = new Map(live.map(function(name, index) { return [name, index]; }).filter(function(item) { return item[0]; }));
  const used = new Set();
  for (let index = 0; index < snapshot.length; index++) {
    const name = snapshot[index];
    const column = name ? columns.get(name) : (live[index] === '' ? index : undefined);
    if (column === undefined || used.has(column) || (name && live.indexOf(name) !== live.lastIndexOf(name))) {
      throw new Error('A source tab has different or ambiguous column headers. Review its columns before restoring.');
    }
    used.add(column);
  }
  const result = Array.from({length: live.length}, function() { return {}; });
  snapshot.forEach(function(name, index) { result[name ? columns.get(name) : index] = cells[index] || {}; });
  return result;
}

function restoreFormulaAt_(formula, row, column) {
  // Skip quoted sheet names and literal strings. Convert R1C1 references using
  // the destination coordinates so a copied row keeps its relative formulas.
  const pattern = /"(?:[^"]|"")*"|'(?:[^']|'')*'|(?<![\w.$])(?:R(?:\[-?\d+\]|\d+)?C(?:\[-?\d+\]|\d+)?|[RC](?:\[-?\d+\]|\d+)?)(?![\w.!\[(])/gi;
  return formula.replace(pattern, function(token) {
    if (token[0] === '"' || token[0] === "'") return token;
    const match = /^(?:R(\[-?\d+\]|\d+)?(C(\[-?\d+\]|\d+)?)?|C(\[-?\d+\]|\d+)?)$/i.exec(token);
    if (!match) return token;
    function part(value, position, letters) {
      const absolute = Boolean(value && value[0] !== '[');
      const index = absolute ? Number(value) : position + Number(value ? value.slice(1, -1) : 0);
      if (index < 1) return null;
      return (absolute ? '$' : '') + (letters ? archiveColumn_(index) : index);
    }
    const r = /^R/i.test(token) ? part(match[1], row, false) : '';
    const c = match[2] || /^C/i.test(token) ? part(match[3] || match[4], column, true) : '';
    return r === null || c === null ? '#REF!' : c + r;
  });
}

function restorePlaceCells_(snapshot, table, record, destination) {
  const cells = restoreReorder_(snapshot.headers, table.headers, record.cells);
  const formulas = restoreReorder_(snapshot.headers, table.headers, record.formulas || []);
  formulas.forEach(function(formula, index) {
    if (typeof formula === 'string' && formula && cells[index]?.userEnteredValue?.formulaValue) {
      cells[index] = Object.assign({}, cells[index], {userEnteredValue: {formulaValue: restoreFormulaAt_(formula, destination, index + 1)}});
    }
  });
  return cells;
}
