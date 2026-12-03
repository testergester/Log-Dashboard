const crypto = require('node:crypto');
const zlib = require('node:zlib');

const copy = value => JSON.parse(JSON.stringify(value));
const fromCell = cell => {
  const value = cell?.userEnteredValue || {};
  return value.formulaValue ?? value.stringValue ?? value.numberValue ?? value.boolValue ?? '';
};
const entered = value => {
  if (value === '' || value == null) return {};
  if (typeof value === 'object') return copy(value);
  const type = typeof value === 'number' ? 'numberValue' : typeof value === 'boolean' ? 'boolValue' : 'stringValue';
  return {userEnteredValue: {[type]: value}};
};

function fixtureSheets(hooks = {}) {
  const tabs = new Map();
  let nextId = 1;
  const findId = id => [...tabs.values()].find(sheet => sheet.getSheetId() === id);
  const display = value => {
    if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
    return String(value ?? '');
  };
  function add(name, data = [], id, grid = {}) {
    while (findId(nextId)) nextId++;
    const sheetId = id ?? nextId++;
    const sheet = {
      data, formats: new Map(), nRows: grid.rowCount || 200, nCols: grid.columnCount || 26,
      getName: () => name, getSheetId: () => sheetId,
      getLastRow: () => data.length, getLastColumn: () => data.reduce((width, row) => Math.max(width, row.length), 0),
      getMaxRows: () => sheet.nRows, getMaxColumns: () => sheet.nCols,
      getRange(r, c, h = 1, w = 1) {
        const read = cell => Array.from({length: h}, (_, i) => Array.from({length: w}, (_, j) => cell(data[r - 1 + i]?.[c - 1 + j], r + i, c + j)));
        return {
          getDisplayValues: () => read((value, y, x) => hooks.display?.(name, y, x) ??
            (typeof value === 'object' && value !== null ? value.display ?? fromCell(value) : display(value))),
          getValues: () => read(value => typeof value === 'object' && value !== null ? value.raw ?? fromCell(value) : value ?? ''),
          getFormulas: () => read(value => value?.userEnteredValue?.formulaValue ?? ''),
          getFormulasR1C1: () => read(value => value?.relative ?? ''),
          setValues(values) { values.forEach((row, i) => row.forEach((value, j) => { (data[r - 1 + i] ||= [])[c - 1 + j] = value; })); },
        };
      },
    };
    tabs.set(name, sheet);
    return sheet;
  }
  const book = {
    getSheetByName: name => tabs.get(name),
    getSheets: () => [...tabs.values()],
    getId: () => 'fixture',
  };
  const blob = bytes => ({
    bytes: typeof bytes === 'string' ? Buffer.from(bytes) : Buffer.from(bytes),
    getBytes() { return this.bytes; },
    getDataAsString() { return this.bytes.toString(); },
  });
  const Utilities = {
    getUuid: crypto.randomUUID, DigestAlgorithm: {SHA_256: 'sha256'},
    computeDigest: (_, value) => crypto.createHash('sha256').update(value).digest(),
    base64EncodeWebSafe: value => Buffer.from(value).toString('base64url'),
    base64DecodeWebSafe: value => Buffer.from(value, 'base64url'),
    newBlob: blob,
    gzip: value => blob(zlib.gzipSync(value.bytes)),
    ungzip: value => blob(zlib.gunzipSync(value.bytes)),
  };
  const Sheets = {Spreadsheets: {
    get(_, {ranges, fields}) {
      return {sheets: ranges.map(range => {
        const name = /^'((?:''|[^'])+)'!/.exec(range)[1].replace(/''/g, "'");
        const sheet = tabs.get(name);
        if (!sheet) throw new Error('Unable to parse range');
        if (fields.includes('formattedValue')) {
          const rowData = sheet.getRange(1, 1, sheet.getLastRow(), 4).getDisplayValues().map(row => ({values: row.map(formattedValue => ({formattedValue}))}));
          return {properties: {sheetId: sheet.getSheetId(), gridProperties: {rowCount: sheet.getMaxRows()}}, data: [{rowData}]};
        }
        const rowData = sheet.data.map((row, i) => ({values: row.map((value, j) => {
          const cell = entered(value);
          delete cell.display;
          delete cell.raw;
          delete cell.relative;
          return Object.assign(cell, sheet.formats.get(i + ':' + j));
        })}));
        return {properties: {sheetId: sheet.getSheetId()}, data: [{rowData}]};
      })};
    },
    Values: {
      batchGet(id, {ranges}) {
        return {valueRanges: ranges.map(range => this.get(id, range))};
      },
      get(_, address) {
        const allRows = /^'(.*)'$/.exec(address);
        if (allRows) {
          const sheet = tabs.get(allRows[1]);
          return {values: sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn()).getDisplayValues()};
        }
        const payload = /^'(.*)'!E(\d+):E(\d+)$/.exec(address);
        if (payload) {
          const [, name, start, end] = payload;
          return {values: tabs.get(name).getRange(Number(start), 5, Number(end) - Number(start) + 1, 1).getDisplayValues()};
        }
        const [, name, end] = /^'(.*)'!A1(?::[A-Z]+(\d+))?$/.exec(address);
        const sheet = tabs.get(name), count = Number(end || 1);
        return {values: sheet.getRange(1, 1, count, end ? sheet.getLastColumn() : 1).getDisplayValues()};
      },
      update({values}, _, address) {
        const [, name, start] = /^'(.*)'!A(\d+)$/.exec(address);
        const sheet = tabs.get(name);
        values.forEach((row, index) => { sheet.data[Number(start) + index - 1] = [...row]; });
        hooks.valuesUpdated?.();
      },
    },
    batchUpdate({requests}) {
      hooks.batchStart?.(requests, findId);
      const replies = requests.map(request => {
        if (request.addSheet) {
          const props = request.addSheet.properties;
          const sheet = add(props.title, [], props.sheetId, props.gridProperties);
          return {addSheet: {properties: {sheetId: sheet.getSheetId()}}};
        }
        if (request.appendDimension) {
          const {sheetId, dimension, length} = request.appendDimension;
          const sheet = findId(sheetId);
          if (dimension === 'ROWS') sheet.nRows += length;
          else sheet.nCols += length;
          return {};
        }
        const command = request.deleteDimension || request.updateCells;
        const range = command.range || command.start;
        const sheet = findId(range.sheetId);
        if (request.deleteDimension) sheet.data.splice(range.startIndex, range.endIndex - range.startIndex);
        else command.rows.forEach((row, index) => {
          row.values.forEach((cell, column) => {
            const y = range.rowIndex + index, x = range.columnIndex + column;
            const target = sheet.data[y] ||= [];
            const value = fromCell(cell);
            target[x] = cell?.userEnteredValue?.formulaValue ? copy(cell) : value;
            if (command.fields.includes('userEnteredFormat')) {
              const {userEnteredFormat, textFormatRuns} = cell;
              sheet.formats.set(y + ':' + x, copy({userEnteredFormat, textFormatRuns}));
            }
          });
        });
        return {};
      });
      hooks.batchEnd?.(requests, findId);
      return {replies};
    },
  }};
  return {tabs, book, add, Sheets, Utilities};
}

module.exports = {fixtureSheets};
