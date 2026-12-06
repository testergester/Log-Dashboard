import React, {useImperativeHandle, useMemo, useRef, useState} from 'react';
import {
  analyzeJournalEntries,
  findMatchingClassId,
  loadSheetJs,
  MAX_JOURNAL_FILES,
  readJournalXls,
  validateJournalBatch,
} from '../journal-import.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Input,
  Select,
  useToast,
} from '../design-system/index.js';
import {formatShortDate, recordClassJournalDate, todayIso} from './useWorkspace.js';

const CREATE_NEW_CLASS = '__create__';

export const XlsJournalImport = React.forwardRef(function XlsJournalImport(
  {data, onMutate, onClose, onBusyChange, hideInlineButton = false},
  ref,
) {
  const toast = useToast();
  const fileInputRef = useRef(null);
  const activeClasses = useMemo(
    () => (data.classes || []).filter((c) => c.active).sort((a, b) => a.name.localeCompare(b.name)),
    [data.classes],
  );

  const [xlsFiles, setXlsFiles] = useState([]);
  const [xlsError, setXlsError] = useState('');
  const [xlsReading, setXlsReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [joinedOn, setJoinedOn] = useState(() => todayIso());

  const openPicker = () => {
    if (!busy && !xlsReading) fileInputRef.current?.click();
  };

  useImperativeHandle(ref, () => ({openPicker}), [busy, xlsReading]);

  const setBusyState = (val) => {
    setBusy(val);
    onBusyChange?.(val);
  };

  const analyzedXlsFiles = useMemo(() => {
    return xlsFiles.map((item) => {
      if (item.blocked || !item.parsed) return {...item, analysis: null};
      const existing = item.targetClassId && item.targetClassId !== CREATE_NEW_CLASS
        ? (data.students || []).filter((s) => s.officialGroupId === item.targetClassId)
        : [];
      return {...item, analysis: analyzeJournalEntries(item.entries, existing)};
    });
  }, [xlsFiles, data.students]);

  const xlsSummary = useMemo(() => {
    let selectedFiles = 0;
    let totalToAdd = 0;
    let totalSkipped = 0;
    const classesToCreate = new Set();
    let blocking = 0;
    for (const item of analyzedXlsFiles) {
      if (!item.selected || item.blocked || !item.analysis) continue;
      selectedFiles += 1;
      totalToAdd += item.analysis.readyCount;
      totalSkipped += item.analysis.skippedExistingCount;
      if (item.targetClassId === CREATE_NEW_CLASS) classesToCreate.add(item.parsed.classId);
      if (!item.targetClassId || item.analysis.errorCount > 0 || item.analysis.noRowsSelected) blocking += 1;
      if (item.analysis.hasRepeatedNames && !item.confirmRepeatedNames) blocking += 1;
    }
    return {
      selectedFiles,
      totalToAdd,
      totalSkipped,
      newClassCount: classesToCreate.size,
      canSave: selectedFiles > 0 && blocking === 0,
    };
  }, [analyzedXlsFiles]);

  const processFiles = async (picked) => {
    if (!picked.length) return;
    if (picked.length > MAX_JOURNAL_FILES) {
      setXlsError(`Select at most ${MAX_JOURNAL_FILES} .xls files at a time.`);
      return;
    }
    setXlsReading(true);
    setXlsError('');
    try {
      const xlsx = await loadSheetJs();
      const rawItems = [];
      for (const file of picked) {
        try {
          const parsed = await readJournalXls(file, xlsx);
          rawItems.push({filename: file.name, size: file.size, parsed, parseError: ''});
        } catch (err) {
          rawItems.push({filename: file.name, size: file.size, parsed: null, parseError: err.message || 'Could not parse .xls file.'});
        }
      }
      const batch = validateJournalBatch(rawItems);
      if (batch.batchError) setXlsError(batch.batchError);
      const next = batch.items.map((it) => {
        const matched = it.parsed ? findMatchingClassId(it.parsed, activeClasses) : '';
        const targetClassId = it.parsed ? (matched || CREATE_NEW_CLASS) : '';
        return {
          id: crypto.randomUUID(),
          filename: it.filename,
          parsed: it.parsed,
          entries: it.parsed ? it.parsed.entries.map((row) => ({...row})) : [],
          blocked: it.blocked,
          blockReason: it.blockReason,
          targetClassId,
          selected: !it.blocked && Boolean(it.parsed),
          confirmRepeatedNames: false,
        };
      });
      setXlsFiles(next);
    } catch (err) {
      setXlsError(err.message || 'Could not read .xls files.');
    } finally {
      setXlsReading(false);
    }
  };

  const handleSelectXlsFiles = async (e) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    await processFiles(picked);
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    setDragging(false);
    if (busy || xlsReading) return;
    const picked = Array.from(e.dataTransfer?.files || []);
    await processFiles(picked);
  };

  const updateXlsFile = (fileId, updater) => {
    setXlsFiles((prev) => prev.map((f) => (f.id === fileId ? updater(f) : f)));
  };

  const confirmXlsImport = async () => {
    if (!xlsSummary.canSave) return;
    setBusyState(true);
    try {
      let totalAdded = 0;
      let totalSkipped = 0;
      let createdClasses = 0;
      const createdByClassId = new Map();
      for (const item of analyzedXlsFiles) {
        if (!item.selected || item.blocked || !item.analysis) continue;
        const included = item.analysis.entries.filter((r) => r.included);
        const students = included.map((r) => ({
          name: r.displayName.trim().replace(/\s+/gu, ' '),
          sourceName: r.sourceName,
        }));
        const createNew = item.targetClassId === CREATE_NEW_CLASS;
        const targetId = createNew
          ? (createdByClassId.get(item.parsed.classId) || item.parsed.classId)
          : item.targetClassId;
        const res = await onMutate('importJournal', {
          classId: targetId,
          className: item.parsed.className,
          subject: item.parsed.subject,
          subjectId: item.parsed.subjectId,
          group: item.parsed.group,
          exportDate: item.parsed.exportDate || undefined,
          createClassIfMissing: createNew,
          students,
          joinedOn: joinedOn || todayIso(),
          confirmRepeatedNames: Boolean(item.confirmRepeatedNames),
        });
        if (res?.createdClass) {
          createdClasses += 1;
          createdByClassId.set(item.parsed.classId, res.classId || targetId);
        }
        if (item.parsed.exportDate) {
          recordClassJournalDate(res?.classId || targetId, {
            date: item.parsed.exportDate,
            action: res?.createdClass ? 'added' : 'updated',
          });
        }
        totalAdded += res?.count ?? item.analysis.readyCount;
        totalSkipped += res?.skipped ?? item.analysis.skippedExistingCount;
      }
      const parts = [];
      if (createdClasses) parts.push(`Created ${createdClasses} class${createdClasses === 1 ? '' : 'es'}`);
      parts.push(`added ${totalAdded} student${totalAdded === 1 ? '' : 's'}`);
      if (totalSkipped) parts.push(`${totalSkipped} existing skipped`);
      toast({
        title: 'Journal import completed',
        message: parts.join(' · ') + '.',
        tone: 'success',
      });
      setXlsFiles([]);
      setXlsError('');
      onClose?.();
    } catch (e) {
      toast({title: 'Import failed', message: e?.message || 'Could not save imported students.', tone: 'danger'});
    } finally {
      setBusyState(false);
    }
  };

  return (
    <div className="nu-stack" style={{gap: 12}}>
      <input
        ref={fileInputRef}
        type="file"
        accept=".xls,application/vnd.ms-excel"
        multiple
        disabled={busy || xlsReading}
        onChange={handleSelectXlsFiles}
        style={{display: 'none'}}
      />

      {!analyzedXlsFiles.length && (
        <div
          role="button"
          tabIndex={0}
          onClick={openPicker}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPicker(); } }}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          style={{
            border: `2px dashed ${dragging ? 'var(--edu-color-primary, #0077ff)' : 'var(--edu-color-border-strong, #c9d6ea)'}`,
            borderRadius: 14,
            padding: '28px 20px',
            textAlign: 'center',
            cursor: busy || xlsReading ? 'wait' : 'pointer',
            background: dragging ? 'var(--edu-blue-tint, #f0f7ff)' : 'var(--edu-color-surface-sunken, #f7faff)',
            transition: 'border-color 150ms ease, background 150ms ease',
            display: 'grid',
            gap: 8,
            justifyItems: 'center',
          }}
        >
          {!hideInlineButton && (
            <Button size="sm" icon="upload" disabled={busy || xlsReading} onClick={(e) => { e.stopPropagation(); openPicker(); }}>
              Upload .xls journal
            </Button>
          )}
          <div className="edu-title" style={{fontSize: 15}}>
            {hideInlineButton ? 'Drop .xls journal file(s) here or click to browse' : 'or drag and drop .xls file(s) here'}
          </div>
          <div className="edu-small">
            Official Журнал предмета exports · Up to 8 files, 2 MiB each · Parsed locally in your browser
          </div>
        </div>
      )}

      {xlsReading && <Alert tone="info" title="Reading files">Parsing binary .xls journals…</Alert>}
      {xlsError && <Alert tone="danger" title="Import check">{xlsError}</Alert>}
      {analyzedXlsFiles.length > 0 && (
        <Field label="Enrollment Start Date" hint="Defaults to today; choose an earlier date (e.g. start of semester) to backdate enrollments">
          <Input type="date" value={joinedOn} onChange={(e) => setJoinedOn(e.target.value)} style={{maxWidth: 210}} />
        </Field>
      )}

      <div className="nu-stack" style={{gap: 14, maxHeight: '50vh', overflowY: 'auto'}}>
        {analyzedXlsFiles.map((item) => (
          <Card
            key={item.id}
            title={item.filename}
            action={
              !item.blocked && (
                <label className="nu-row" style={{gap: 6, cursor: 'pointer'}}>
                  <input
                    type="checkbox"
                    checked={item.selected}
                    disabled={busy}
                    onChange={(e) => updateXlsFile(item.id, (f) => ({...f, selected: e.target.checked}))}
                  />
                  <span className="edu-small">Include file</span>
                </label>
              )
            }
          >
            {item.blocked ? (
              <Alert tone="danger" title="Blocked">{item.blockReason}</Alert>
            ) : (
              <div className="nu-stack" style={{gap: 10}}>
                <div className="nu-row" style={{flexWrap: 'wrap', gap: 6}}>
                  <Badge tone="info">{item.parsed.className}</Badge>
                  <Badge>{item.parsed.subject}</Badge>
                  <Badge tone={item.parsed.group === 1 ? 'success' : item.parsed.group === 2 ? 'warning' : undefined}>
                    {item.parsed.group ? `Group ${item.parsed.group}` : 'Whole class'}
                  </Badge>
                  <Badge>{item.parsed.yearId}</Badge>
                  {item.parsed.exportDate && <Badge>Date: {formatShortDate(item.parsed.exportDate)}</Badge>}
                  {item.parsed.teacherName && <Badge>Teacher: {item.parsed.teacherName}</Badge>}
                </div>

                <Field label={`Destination class for ${item.parsed.className}`}>
                  <Select
                    value={item.targetClassId}
                    disabled={busy}
                    onChange={(e) => updateXlsFile(item.id, (f) => ({...f, targetClassId: e.target.value}))}
                    options={[
                      {value: CREATE_NEW_CLASS, label: `Create new class: ${item.parsed.className} · ${item.parsed.subject}`},
                      ...activeClasses.map((c) => ({value: c.id, label: `Existing class: ${c.name} · ${c.subject}`})),
                    ]}
                  />
                </Field>

                {item.analysis?.hasRepeatedNames && (
                  <label className="nu-row" style={{gap: 8}}>
                    <input
                      type="checkbox"
                      checked={item.confirmRepeatedNames}
                      disabled={busy}
                      onChange={(e) => updateXlsFile(item.id, (f) => ({...f, confirmRepeatedNames: e.target.checked}))}
                    />
                    <span className="edu-small">Confirm repeated names in this file are distinct namesakes</span>
                  </label>
                )}

                {item.analysis?.noRowsSelected && (
                  <Alert tone="warning" title="No rows selected">Select at least one student row or uncheck this file.</Alert>
                )}

                <div style={{overflowX: 'auto'}}>
                  <table style={{width: '100%', borderCollapse: 'collapse', fontSize: 13}}>
                    <thead>
                      <tr style={{textAlign: 'left', borderBottom: '1px solid var(--edu-border, #e2e8f0)'}}>
                        <th style={{padding: '6px 4px'}}>Use</th>
                        <th style={{padding: '6px 4px'}}>Original (Excel)</th>
                        <th style={{padding: '6px 4px'}}>Shown (Uzbek Latin)</th>
                        <th style={{padding: '6px 4px'}}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {item.analysis?.entries.map((row, idx) => (
                        <tr key={row.rowIndex} style={{borderBottom: '1px solid var(--edu-border-subtle, #f1f5f9)'}}>
                          <td style={{padding: '6px 4px'}}>
                            <input
                              type="checkbox"
                              checked={row.included}
                              disabled={busy}
                              onChange={(e) =>
                                updateXlsFile(item.id, (f) => ({
                                  ...f,
                                  entries: f.entries.map((en, i) => (i === idx ? {...en, included: e.target.checked} : en)),
                                }))
                              }
                            />
                          </td>
                          <td style={{padding: '6px 4px', fontFamily: 'monospace', fontSize: 12}}>{row.sourceName}</td>
                          <td style={{padding: '6px 4px', minWidth: 180}}>
                            <Input
                              value={row.displayName}
                              disabled={busy || !row.included}
                              onChange={(e) =>
                                updateXlsFile(item.id, (f) => ({
                                  ...f,
                                  entries: f.entries.map((en, i) => (i === idx ? {...en, displayName: e.target.value} : en)),
                                }))
                              }
                            />
                          </td>
                          <td style={{padding: '6px 4px'}}>
                            {row.status === 'error' && <Badge tone="danger">{row.error}</Badge>}
                            {row.status === 'excluded' && <Badge>Excluded</Badge>}
                            {row.status === 'existing' && (
                              <Badge tone="info">
                                Already in class{row.exactMatch?.name && row.exactMatch.name !== row.sourceName ? ` (${row.exactMatch.name})` : ''} · skipped
                              </Badge>
                            )}
                            {row.status === 'possible-match' && (
                              <Badge tone="warning">
                                Possible match: {row.possibleMatches.map((m) => m.name).join(', ')}
                              </Badge>
                            )}
                            {row.status === 'ready' && (
                              <Badge tone="success">
                                {row.converted ? 'Cyrillic → Uzbek Latin' : 'Uzbek Latin (copied)'}
                              </Badge>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </Card>
        ))}
      </div>

      {analyzedXlsFiles.length > 0 && (
        <Alert tone={xlsSummary.canSave ? 'success' : 'warning'} title="Batch summary">
          {xlsSummary.selectedFiles} file(s) selected
          {xlsSummary.newClassCount ? ` · ${xlsSummary.newClassCount} new class(es) to create` : ''}
          {` · ${xlsSummary.totalToAdd} new student(s) · ${xlsSummary.totalSkipped} existing skipped by original name.`}
        </Alert>
      )}

      <div className="nu-row" style={{justifyContent: 'space-between', gap: 8, paddingTop: 4}}>
        <div>
          {analyzedXlsFiles.length > 0 && (
            <Button variant="outline" size="sm" icon="upload" disabled={busy || xlsReading} onClick={openPicker}>
              Choose different file(s)
            </Button>
          )}
        </div>
        <div className="nu-row" style={{gap: 8}}>
          <Button variant="ghost" disabled={busy} onClick={() => onClose?.()}>Cancel</Button>
          <Button icon="check" loading={busy} disabled={!xlsSummary.canSave} onClick={confirmXlsImport}>
            Import {xlsSummary.totalToAdd} student{xlsSummary.totalToAdd === 1 ? '' : 's'}
          </Button>
        </div>
      </div>
    </div>
  );
});
