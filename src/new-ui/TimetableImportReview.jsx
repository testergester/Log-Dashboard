import React from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Input,
  Select,
} from '../design-system/index.js';
import {
  ACTIVITY_OPTIONS,
  CREATE_NEW_TARGET,
  SUBGROUP_OPTIONS,
  WEEKDAY_OPTIONS,
} from './timetable-import-helpers.js';

export function TimetableImportReview({
  drafts,
  activeClasses,
  validation,
  draftStats,
  saving,
  updateDraft,
}) {
  if (!drafts.length) return null;

  return (
    <div className="nu-stack" style={{gap: 12}}>
      <Alert tone={saving ? 'info' : (validation.ok ? 'success' : 'warning')} title={saving ? 'Populating timetable' : 'Extracted schedule review'}>
        {saving
          ? `Saving ${draftStats.selected} class(es) and ${draftStats.meetings} weekly sessions…`
          : validation.ok
            ? `${draftStats.selected} class(es) selected · ${draftStats.updates} existing schedule(s) to update · ${draftStats.creates} new class(es) to create · ${draftStats.meetings} weekly sessions.`
            : validation.error}
      </Alert>

      <div className="nu-stack" style={{gap: 10, maxHeight: '42vh', overflowY: 'auto'}}>
        {drafts.map((d) => (
          <Card
            key={d.uid}
            title={d.name || d.requestedId || 'Untitled class'}
            action={
              <div className="nu-row" style={{gap: 8}}>
                <Badge tone={d.targetMode === 'update' ? 'info' : 'success'}>
                  {d.targetMode === 'update' ? `Updates ${d.matchedExistingName || d.targetClassId}` : 'New class'}
                </Badge>
                {d.subgroup && (
                  <Badge tone={d.subgroup === 1 ? 'success' : 'warning'}>Group {d.subgroup}</Badge>
                )}
                <label className="nu-row" style={{gap: 6, cursor: 'pointer'}}>
                  <input
                    type="checkbox"
                    checked={d.included}
                    disabled={saving}
                    onChange={(e) => updateDraft(d.uid, (cur) => ({...cur, included: e.target.checked}))}
                  />
                  <span className="edu-small">Include</span>
                </label>
              </div>
            }
          >
            <div className="nu-stack" style={{gap: 10, opacity: d.included ? 1 : 0.5}}>
              <div className="nu-grid-4">
                <Field label="Target">
                  <Select
                    value={d.targetMode === 'update' ? d.targetClassId : CREATE_NEW_TARGET}
                    disabled={saving || !d.included}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === CREATE_NEW_TARGET) {
                        updateDraft(d.uid, (cur) => ({...cur, targetMode: 'create', targetClassId: '', matchedExistingName: ''}));
                      } else {
                        const found = activeClasses.find((c) => c.id === val);
                        updateDraft(d.uid, (cur) => ({
                          ...cur,
                          targetMode: 'update',
                          targetClassId: val,
                          matchedExistingName: found?.name || val,
                          name: found?.name || cur.name,
                        }));
                      }
                    }}
                    options={[
                      {value: CREATE_NEW_TARGET, label: 'Create new class'},
                      ...activeClasses.map((c) => ({value: c.id, label: `Update: ${c.name} · ${c.subject}`})),
                    ]}
                  />
                </Field>
                <Field label="Class name">
                  <Input
                    value={d.name}
                    disabled={saving || !d.included}
                    onChange={(e) => {
                      const nextName = e.target.value;
                      updateDraft(d.uid, (cur) => ({
                        ...cur,
                        name: nextName,
                        ...(cur.targetMode === 'create' ? {requestedId: ''} : {}),
                      }));
                    }}
                  />
                </Field>
                <Field label="Subject">
                  <Input
                    value={d.subject}
                    disabled={saving || !d.included}
                    onChange={(e) => updateDraft(d.uid, (cur) => ({...cur, subject: e.target.value}))}
                  />
                </Field>
                <Field label="Type / Group">
                  <div className="nu-row" style={{gap: 6}}>
                    <Select
                      value={d.activityType || 'regular'}
                      disabled={saving || !d.included}
                      onChange={(e) => updateDraft(d.uid, (cur) => ({...cur, activityType: e.target.value}))}
                      options={ACTIVITY_OPTIONS}
                      style={{flex: 1}}
                    />
                    <Select
                      value={d.subgroup ? String(d.subgroup) : ''}
                      disabled={saving || !d.included}
                      onChange={(e) => updateDraft(d.uid, (cur) => ({...cur, subgroup: e.target.value ? Number(e.target.value) : null}))}
                      options={SUBGROUP_OPTIONS}
                      style={{width: 110}}
                    />
                  </div>
                </Field>
              </div>

              <div className="nu-stack" style={{gap: 6}}>
                {(d.meetings || []).map((m, idx) => (
                  <div key={idx} className="nu-row" style={{gap: 6, flexWrap: 'wrap'}}>
                    <Select
                      value={String(m.weekday || 1)}
                      disabled={saving || !d.included}
                      onChange={(e) => updateDraft(d.uid, (cur) => ({
                        ...cur,
                        meetings: cur.meetings.map((mt, i) => (i === idx ? {...mt, weekday: Number(e.target.value)} : mt)),
                      }))}
                      options={WEEKDAY_OPTIONS}
                      style={{width: 90}}
                    />
                    <Input
                      type="time"
                      value={m.start || ''}
                      disabled={saving || !d.included}
                      onChange={(e) => updateDraft(d.uid, (cur) => ({
                        ...cur,
                        meetings: cur.meetings.map((mt, i) => (i === idx ? {...mt, start: e.target.value} : mt)),
                      }))}
                      style={{width: 120}}
                    />
                    <span className="edu-small">–</span>
                    <Input
                      type="time"
                      value={m.end || ''}
                      disabled={saving || !d.included}
                      onChange={(e) => updateDraft(d.uid, (cur) => ({
                        ...cur,
                        meetings: cur.meetings.map((mt, i) => (i === idx ? {...mt, end: e.target.value} : mt)),
                      }))}
                      style={{width: 120}}
                    />
                    <Input
                      value={m.room || ''}
                      disabled={saving || !d.included}
                      placeholder="Room"
                      onChange={(e) => updateDraft(d.uid, (cur) => ({
                        ...cur,
                        meetings: cur.meetings.map((mt, i) => (i === idx ? {...mt, room: e.target.value} : mt)),
                      }))}
                      style={{flex: 1, minWidth: 90}}
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={saving || !d.included || d.meetings.length <= 1}
                      onClick={() => updateDraft(d.uid, (cur) => ({
                        ...cur,
                        meetings: cur.meetings.filter((_, i) => i !== idx),
                      }))}
                    >
                      ×
                    </Button>
                  </div>
                ))}
                <div>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={saving || !d.included || (d.meetings?.length || 0) >= 28}
                    onClick={() => updateDraft(d.uid, (cur) => ({
                      ...cur,
                      meetings: [...(cur.meetings || []), {weekday: 1, start: '08:00', end: '08:45', room: ''}],
                    }))}
                  >
                    + Add meeting
                  </Button>
                </div>
              </div>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
