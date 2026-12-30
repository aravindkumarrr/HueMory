import { useState } from 'react';
import { api } from './api';
import { ConfirmDialog } from './components';
import { IconButton } from './icons';

export function BackupRestore({ restored }) {
  const [open, show] = useState(false);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [replace, setReplace] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState('');

  function close() {
    show(false); setFile(null); setPreview(null); setReplace(false); setConfirm(''); setError('');
  }

  async function read(next, mode) {
    setBusy(true);
    setError('');
    try {
      const params = new URLSearchParams({ mode, ...(mode === 'replace' ? { confirmation: confirm } : {}) });
      const result = await api('/journal/restore?' + params, { method: 'POST', data: next });
      if (mode === 'preview') setPreview(result);
      else {
        setSummary(result.restored + ' palettes restored. ' + result.skipped_duplicates + ' duplicates skipped.');
        close();
        restored();
      }
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  return <div className="backup-actions">
    <IconButton icon="upload" text label="Restore from backup" onClick={() => { setSummary(''); show(true); }} />
    {summary && <p role="status">{summary}</p>}
    {open && <ConfirmDialog title="Restore journal backup" description="Choose a HueMory ZIP to preview what it contains." busy={busy} cancel={close}>
      <label className="button file-button">Choose backup ZIP
        <input type="file" aria-label="Choose backup ZIP" accept=".zip,application/zip" disabled={busy} onChange={event => {
          const next = event.target.files[0];
          if (next) { setFile(next); setPreview(null); setReplace(false); setConfirm(''); read(next, 'preview'); }
        }} />
      </label>
      {file && <p>{file.name} · {(file.size / (1024 * 1024)).toFixed(2)} MB</p>}
      {busy && <p role="status">{preview ? 'Restoring your backup…' : 'Validating your backup…'}</p>}
      {preview && <div className="backup-preview">
        <p>{preview.palettes} palettes · {preview.photos} photos · {preview.collections} collections</p>
        <p>{preview.notes} notes · {preview.tags} tags · {preview.feelings} feelings · Backup version {preview.version}</p>
        <p>{preview.duplicates} existing palettes will be skipped when merging.</p>
        {replace && <label>Type REPLACE to erase the existing journal and restore this ZIP.
          <input value={confirm} onChange={event => setConfirm(event.target.value)} autoComplete="off" /></label>}
      </div>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" disabled={busy} onClick={close}>Close</button>
        {preview && !replace && <>
          <button type="button" disabled={busy} className="primary" onClick={() => read(file, 'merge')}>Merge backup</button>
          <button type="button" disabled={busy} onClick={() => setReplace(true)}>Replace journal</button>
        </>}
        {preview && replace && <button type="button" className="destructive" disabled={busy || confirm !== 'REPLACE'}
          onClick={() => read(file, 'replace')}>Erase and restore</button>}
      </div>
    </ConfirmDialog>}
  </div>;
}
