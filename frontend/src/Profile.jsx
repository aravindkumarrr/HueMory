import { useState } from 'react';
import { api } from './api';
import { HoldButton } from './HoldButton';
import { BackupRestore } from './BackupRestore';
import { ColorPicker } from './Pickers';
import { Checks, ConfirmDialog, PageHeader, SelectField } from './components';
import { Icon, IconButton } from './icons';

import { PinSettings } from './JournalLock';

export function Profile({ account, update, signedOut, lockRequested, restored }) {
  const backupKey = 'huemory-backup:' + account.email;
  const [lastBackup, setLastBackup] = useState(() => {
    try { return JSON.parse(localStorage.getItem(backupKey)); } catch { return null; }
  });
  const [edit, setEdit] = useState(false);
  const [remove, setRemove] = useState(false);
  const [email, setEmail] = useState(account.email);
  const [name, setName] = useState(account.name);
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [changePassword, setChangePassword] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [afterPhoto, setAfterPhoto] = useState(account.journal?.after_photo || 'ask');
  const [pinned, setPinned] = useState(account.journal?.pinned || []);

  async function run(task) {
    setBusy(true);
    setError('');
    setMessage('');
    try { await task(); } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }

  function startEdit() {
    setEmail(account.email);
    setName(account.name);
    setPassword('');
    setNewPassword('');
    setChangePassword(false);
    setRemove(false);
    setEdit(true);
  }

  const needsPassword = account.email !== email.trim().toLowerCase() || changePassword;
  return <section className="profile">
    <PageHeader title="Profile">
      <div className="heading-actions">
        <IconButton icon="logout" text label="Log out" disabled={busy} onClick={() => run(async () => {
          await api('/logout', { method: 'POST' });
          signedOut();
        })} />
      </div>
    </PageHeader>
    <div className="profile-grid profile-pair">
    <section className="profile-section">
      <div className="panel-heading"><h2>Quick Drop settings</h2></div>
      <form className="form-fields" onSubmit={event => {
        event.preventDefault();
        run(async () => {
          const result = await api('/profile/journal', { method: 'PATCH', data: { after_photo: afterPhoto, pinned } });
          update(result);
          setMessage('Quick Drop settings saved.');
        });
      }}>
        <SelectField label="After a photo" value={afterPhoto} onChange={event => setAfterPhoto(event.target.value)}>
          <option value="save">Just save</option>
          <option value="ask">Ask how I felt</option>
          <option value="editor">Open full editor</option>
        </SelectField>
        <Checks legend="Pin fields to the after-save sheet" values={[
          { value: 'tags', label: 'Tags' }, { value: 'collections', label: 'Collections' },
          { value: 'title', label: 'Title' }, { value: 'category', label: 'Category' },
          { value: 'caught', label: 'What caught your eye' },
        ]} selected={pinned} onChange={setPinned} />
        <button className="primary" type="submit" disabled={busy}>Save Quick Drop settings</button>
      </form>
    </section>
    <section className="profile-section">
      <div className="panel-heading"><h2>Personal accent</h2></div>
      <div className="accent-preview" aria-hidden="true" />
      <div className="accent-row">
        <code>{account.accent.hex}</code> <small>· {account.accent.locked ? 'Locked' : 'Automatic'}</small>
      </div>
      <p className="muted">The automatic accent starts adapting after five palettes.</p>
      <ColorPicker label="Choose a custom accent" value={account.accent.hex}
        onChange={hex => run(async () => update(await api('/profile/accent', { method: 'PATCH', data: { action: 'custom', hex } })))} />
        <div className="actions accent-actions">
          <IconButton icon="lock" text label="Lock current accent" disabled={busy || account.accent.locked}
            onClick={() => run(async () => update(await api('/profile/accent', { method: 'PATCH', data: { action: 'lock' } })))} />
          <IconButton icon="reset" text label="Reset to automatic accent" disabled={busy}
            onClick={() => run(async () => update(await api('/profile/accent', { method: 'PATCH', data: { action: 'reset' } })))} />
        </div>
    </section>
    </div>
    <div className="profile-grid profile-pair">
    <section className="profile-section">
      <div className="panel-heading"><h2>Account</h2>
        {!edit && <IconButton icon="edit" text label="Edit profile" onClick={startEdit} disabled={busy} />}
      </div>
      {edit ? <form className="form-fields" onSubmit={event => {
        event.preventDefault();
        run(async () => {
          update(await api('/profile', { method: 'PATCH', data: {
            email, name, current_password: password, new_password: changePassword ? newPassword : null,
          } }));
          setEdit(false);
          setPassword('');
          setNewPassword('');
          setMessage('Profile saved.');
        });
      }}>
        <label>Name <small className="optional">Optional</small><input autoFocus value={name} maxLength={80} autoComplete="name"
          onChange={event => setName(event.target.value)} /></label>
        <label>Email<input type="email" value={email} required maxLength={254} autoComplete="email"
          onChange={event => setEmail(event.target.value)} /></label>
        <button type="button" className="link left-align" onClick={() => setChangePassword(!changePassword)}>
          {changePassword ? 'Keep current password' : 'Change password'}</button>
        {needsPassword && <label>Current password<input type="password" required value={password} autoComplete="current-password"
          maxLength={128} onChange={event => setPassword(event.target.value)} /></label>}
        {changePassword && <label>New password<input type="password" required value={newPassword} minLength={12}
          maxLength={128} autoComplete="new-password" onChange={event => setNewPassword(event.target.value)} /></label>}
        <div className="actions"><button type="submit" className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
          <button className="link" type="button" disabled={busy} onClick={() => { setEdit(false); setPassword(''); }}>Cancel</button>
        </div>
      </form> : <dl>
        {account.name && <div><dt>Name</dt><dd>{account.name}</dd></div>}
        <div><dt>Email</dt><dd>{account.email}</dd></div>
      </dl>}
    </section>
    <PinSettings configured={account.controls?.pin_set} minutes={account.controls?.idle_minutes} requested={lockRequested} update={update} />
    </div>
    <section className="profile-section profile-backup">
      <div className="panel-heading"><h2>Journal backup</h2></div>
      <p>Export or restore your photos, palette details, and collections.</p>
      <div className="actions backup-buttons">
        <IconButton icon="download" text label="Download journal backup" disabled={busy} onClick={() => run(async () => {
          const response = await fetch('/api/journal/export');
          if (!response.ok) throw new Error('Backup could not be downloaded.');
          const blob = await response.blob();
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = 'huemory-journal.zip';
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1500);
          const info = { at: new Date().toISOString(), size: blob.size };
          localStorage.setItem(backupKey, JSON.stringify(info));
          setLastBackup(info);
        })} />
        <BackupRestore restored={restored} />
      </div>
      {lastBackup && <p>Last downloaded {new Date(lastBackup.at).toLocaleString()} · {(lastBackup.size / (1024 * 1024)).toFixed(2)} MB</p>}
    </section>
    <section className="profile-danger">
      <div className="title-row"><h2>Account deletion</h2>
        <IconButton icon="trash" text className="delete-account-trigger" label="Delete account" disabled={busy} onClick={() => {
          setPassword('');
          setEdit(false);
          setError('');
          setRemove(true);
        }} />
      </div>
      {remove && <ConfirmDialog title="Delete your account?"
        description="Enter your password, then hold the confirmation for seven seconds. Releasing early cancels the hold."
        busy={busy} cancel={() => { setRemove(false); setPassword(''); setError(''); }}>
      <div className="form-fields">
        <label>Confirm with your current password<input type="password" autoComplete="current-password"
          required maxLength={128} value={password} onChange={event => setPassword(event.target.value)} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button data-dialog-focus className="secondary" type="button" disabled={busy}
            onClick={() => { setRemove(false); setPassword(''); setError(''); }}>Cancel</button>
          <HoldButton disabled={busy || !password} onConfirm={() => run(async () => {
            await api('/profile', { method: 'DELETE', data: { current_password: password } });
            signedOut();
          })} />
        </div>
      </div></ConfirmDialog>}
    </section>
    {error && !remove && <p className="error" role="alert">{error}</p>}
    <p className={message ? 'status' : 'sr-only'} role="status">{message}</p>
  </section>;
}
