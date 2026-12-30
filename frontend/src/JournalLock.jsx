import { useEffect, useState } from 'react';
import { api } from './api';
import { ConfirmDialog, SelectField } from './components';

export function PinSettings({ configured, requested, update, minutes }) {
  const [previous, setPrevious] = useState('');
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (requested && !configured) {
      const frame = requestAnimationFrame(() => document.getElementById('journal-lock-settings')?.scrollIntoView({ block: 'nearest' }));
      return () => cancelAnimationFrame(frame);
    }
  }, [requested, configured]);

  async function save(remove = false) {
    if (!remove && pin !== confirm) {
      setError('The new PINs don’t match.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      update(await api('/profile/pin', { method: 'PATCH',
        data: { current_pin: configured ? previous : null, new_pin: remove ? null : pin } }));
      setPrevious('');
      setPin('');
      setConfirm('');
      setNotice(remove ? 'PIN removed.' : 'PIN saved.');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  return <section className="profile-section" id="journal-lock-settings">
    <div className="panel-heading"><h2>Journal lock</h2></div>
    <p>{requested && !configured ? 'Create a PIN to use the lock in the header.' :
      'Use a PIN to uncover the journal after locking it on this screen.'}</p>
    <form className="form-fields" onSubmit={event => { event.preventDefault(); save(); }}>
      {configured && <PinInput label="Current PIN" value={previous} change={setPrevious} />}
      <PinInput label="New PIN" value={pin} change={setPin} />
      <PinInput label="Confirm new PIN" value={confirm} change={setConfirm} />
      <div className="actions">
        <button className="primary" type="submit" disabled={busy}>{configured ? 'Change PIN' : 'Create PIN'}</button>
        {configured && <button type="button" disabled={busy || previous.length < 4}
          onClick={() => save(true)}>Remove PIN</button>}
      </div>
    </form>
    {configured && <SelectField label="Lock after inactivity" value={minutes || 0} disabled={busy} onChange={async event => {
      setBusy(true); setError('');
      try { update(await api('/profile/pin/timeout', { method: 'PATCH', data: { minutes: Number(event.target.value) } })); }
      catch (failure) { setError(failure.message); }
      finally { setBusy(false); }
    }}><option value="0">Off</option>{[1, 5, 15, 30, 60].map(value => <option key={value} value={value}>{value} min</option>)}</SelectField>}
    {error && <p role="alert" className="error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}

function PinInput({ label, value, change, focus }) {
  return <label>{label}<span className="pin-entry">
    <input type="text" className="pin-input" aria-label={label} inputMode="numeric" pattern="[0-9]{4,8}" maxLength={8}
      title="Enter 4 to 8 digits" autoComplete="off" autoCorrect="off" spellCheck={false}
      data-1p-ignore data-lpignore="true" data-bwignore required data-dialog-focus={focus || undefined}
      value={value} onChange={event => change(event.target.value.replace(/[^0-9]/g, ''))} />
    <span aria-hidden="true">{'•'.repeat(value.length)}</span>
  </span></label>;
}

export function UnlockJournal({ unlock, signOut }) {
  const [pin, setPin] = useState('');
  const [recover, setRecover] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <ConfirmDialog title="Journal locked" description="Enter your PIN to uncover your journal."
    cancel={() => {}} busy={busy}>
    <form className="form-fields" onSubmit={async event => {
      event.preventDefault();
      setBusy(true);
      setError('');
      try {
        if (recover && pin !== confirm) { setError('The PINs don’t match.'); return; }
        await api(recover ? '/profile/pin/recover' : '/profile/pin/verify', { method: 'POST',
          data: recover ? { password, new_pin: pin } : { pin } });
        unlock();
      } catch (failure) { setError(failure.message); }
      finally { setBusy(false); }
    }}>
      {recover && <label>Account password<input type="password" required autoComplete="current-password"
        value={password} onChange={event => setPassword(event.target.value)} /></label>}
      <PinInput label={recover ? 'New PIN' : 'PIN'} value={pin} change={setPin} focus />
      {recover && <PinInput label="Confirm new PIN" value={confirm} change={setConfirm} />}
      {error && <p role="alert" className="error">{error}</p>}
      <div className="actions">
        <button className="primary" disabled={busy} type="submit">{recover ? 'Set new PIN and unlock' : 'Unlock journal'}</button>
        <button type="button" className="link" disabled={busy} onClick={() => {
          setRecover(!recover); setPin(''); setConfirm(''); setPassword(''); setError('');
        }}>{recover ? 'Use existing PIN' : 'Forgot PIN?'}</button>
        <button className="link" disabled={busy} type="button" onClick={async () => {
          setBusy(true);
          try { await api('/logout', { method: 'POST' }); signOut(); }
          catch (failure) { setError(failure.message); }
          finally { setBusy(false); }
        }}>Log out</button>
      </div>
    </form>
  </ConfirmDialog>;
}
