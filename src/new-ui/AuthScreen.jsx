import React, {useState} from 'react';
import {
  Alert,
  Button,
  Divider,
  Field,
  Input,
  Logo,
  Tabs,
  ThemeToggle,
} from '../design-system/index.js';

export function AuthScreen({configured, emulatorMode, error, onGoogle, onSchool, onEmulator, onDemo}) {
  const [mode, setMode] = useState('google');
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState('');
  const [schoolNumber, setSchoolNumber] = useState('');
  const [city, setCity] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [emuEmail, setEmuEmail] = useState('teacher@example.com');
  const [emuPass, setEmuPass] = useState('test1234');

  const run = async (fn) => {
    setBusy(true);
    setLocalError('');
    try {
      await fn();
    } catch (e) {
      setLocalError(e?.message || 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const tabs = [
    {value: 'google', label: 'Google'},
    {value: 'school', label: 'School Account'},
    ...(emulatorMode ? [{value: 'emulator', label: 'Local Emulator'}] : []),
  ];

  return (
    <div className="nu-auth-page">
      <div className="nu-auth-card nu-stack">
        <div className="nu-auth-top">
          <Logo label="Teaching Desk" href="./new-ui.html" />
          <ThemeToggle />
        </div>

        <div>
          <h1 className="edu-display" style={{fontSize: 28}}>Sign in to your desk</h1>
          <p className="edu-small" style={{marginTop: 6}}>
            Your timetable, attendance checklists, lesson notes, markbook, and analysis — synced with Firebase.
          </p>
        </div>

        {(error || localError) && (
          <Alert tone="danger" title="Sign-in issue">{localError || error}</Alert>
        )}

        {!configured && (
          <Alert tone="warning" title="Firebase not configured">
            Add your Firebase web config to <code>.env.local</code>, or try the interactive Preview Workspace below.
          </Alert>
        )}

        <Tabs label="Sign-in method" value={mode} onChange={setMode} tabs={tabs} />

        {mode === 'google' && (
          <div className="nu-stack nu-stack--sm">
            <Button size="lg" block loading={busy} disabled={!configured} onClick={() => run(onGoogle)}>
              Continue with Google
            </Button>
          </div>
        )}

        {mode === 'school' && (
          <form
            className="nu-stack nu-stack--sm"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => onSchool({schoolNumber, city, username, password}));
            }}
          >
            <div className="nu-grid-even">
              <Field label="School Number">
                <Input required value={schoolNumber} onChange={(e) => setSchoolNumber(e.target.value)} placeholder="e.g. 42" />
              </Field>
              <Field label="City">
                <Input required value={city} onChange={(e) => setCity(e.target.value)} placeholder="e.g. Tashkent" />
              </Field>
            </div>
            <Field label="Username">
              <Input required value={username} onChange={(e) => setUsername(e.target.value)} placeholder="teacher.name" />
            </Field>
            <Field label="Password">
              <Input required type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <Button type="submit" size="lg" block loading={busy} disabled={!configured}>
              Sign in with School Account
            </Button>
          </form>
        )}

        {mode === 'emulator' && emulatorMode && (
          <form
            className="nu-stack nu-stack--sm"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => onEmulator(emuEmail, emuPass));
            }}
          >
            <Field label="Emulator Email">
              <Input required type="email" value={emuEmail} onChange={(e) => setEmuEmail(e.target.value)} />
            </Field>
            <Field label="Password">
              <Input required type="password" value={emuPass} onChange={(e) => setEmuPass(e.target.value)} />
            </Field>
            <Button type="submit" size="lg" block loading={busy}>Sign in (Emulator)</Button>
          </form>
        )}

        <Divider />

        <div className="nu-stack nu-stack--sm">
          <Button variant="secondary" block icon="sparkle" onClick={onDemo}>
            Try Interactive Preview Workspace
          </Button>
          <div className="nu-row nu-row--between">
            <a className="edu-link" href="./astryx.html">← Astryx version</a>
            <a className="edu-link" href="./index.html">Classic version →</a>
          </div>
        </div>
      </div>
    </div>
  );
}
