import { useEffect, useRef, useState } from 'react';
import { api, moods, observations } from './api';
import { Checks, ConfirmDialog, Disclosure, PaletteStrip } from './components';
import { Feelings, mergeFeelings } from './Feelings';
import { Icon } from './icons';
import { ColorPicker } from './Pickers';
import { getPending, queuePhoto, removePending } from './offlineQueue';
import { preparePhoto } from './photoInput';

const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

export function QuickDrop({ photos, added, say, owner, offlineOnly = false }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [batch, setBatch] = useState([]);
  const [duplicates, setDuplicates] = useState([]);
  const [pendingDrops, setPendingDrops] = useState([]);
  const dropping = useRef(false);
  const processPending = useRef(null);
  const [colorForm, setColorForm] = useState(false);
  const [hex, setHex] = useState('#B03020');
  const [note, setNote] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const recent = expanded ? photos : photos.slice(0, 3);
  const today = new Date().toDateString();
  const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

  useEffect(() => {
    if (!owner) return;
    function refresh() {
      getPending(owner).then(items => {
        setPendingDrops(items);
        if (!offlineOnly && navigator.onLine && items.length) processPending.current?.(items);
      }).catch(() => {});
    }
    refresh();
    window.addEventListener('online', refresh);
    return () => window.removeEventListener('online', refresh);
  }, [owner, offlineOnly]);

  async function pick(event) {
    const files = [...event.target.files];
    event.target.value = '';
    await dropFiles(files);
  }

  async function dropFiles(files, retry = null) {
    if (!files.length || dropping.current) return;
    dropping.current = true;
    const entries = retry || files.map(file => ({ id: [...crypto.getRandomValues(new Uint8Array(18))].map(byte => byte.toString(16).padStart(2, '0')).join(''), file, status: 'Waiting' }));
    if (!retry) setBatch(files.length > 1 ? entries : []);
    const mark = (id, status) => setBatch(items => items.map(item => item.id === id ? { ...item, status } : item));
    setBusy(true);
    setStatus('Dropping photos…');
    setError('');
    const saved = [];
    let failures = 0;
    let queued = 0;
    let firstError = '';
    for (let position = 0; position < entries.length; position++) {
      const item = entries[position];
      try {
        if (offlineOnly || !navigator.onLine) {
          await queuePhoto(owner, { id: item.id, file: item.file });
          queued++;
          mark(item.id, 'Queued for reconnect');
          continue;
        }
        const number = (position + 1) + ' of ' + entries.length;
        mark(item.id, 'Preparing');
        setStatus('Preparing ' + number + '…');
        const { file: ready, takenAt } = await preparePhoto(item.file);
        mark(item.id, 'Uploading and extracting');
        setStatus('Uploading and extracting ' + number + '…');
        const photo = await api('/photos/drop', { method: 'POST', data: ready,
          headers: { 'X-Drop-Id': item.id, ...(takenAt ? { 'X-Capture-Date': takenAt } : {}),
            ...(item.allowDuplicate ? { 'X-Allow-Duplicate': 'true' } : {}) } });
        if (retry && owner) await removePending(item.id).catch(() => {});
        setDuplicates(current => current.filter(row => row.id !== item.id));
        mark(item.id, 'Saved');
        saved.push(photo);
        added(photo, false);
      } catch (failure) {
        if (failure.status === 409 && !item.allowDuplicate) {
          setDuplicates(current => current.some(row => row.id === item.id) ? current : [...current, item]);
          mark(item.id, 'Duplicate');
          continue;
        }
        if (failure.status === 410 && retry) { await removePending(item.id).catch(() => {}); continue; }
        if (!navigator.onLine && owner && !offlineOnly) {
          try {
            await queuePhoto(owner, { id: item.id, file: item.file });
            queued++; mark(item.id, 'Queued for reconnect'); continue;
          } catch { /* Keep the file in the upload summary for manual retry. */ }
        }
        mark(item.id, 'Failed');
        failures++;
        firstError ||= failure.message;
        if (failure.status === 401) break;
      }
    }
    dropping.current = false;
    setBusy(false);
    if (owner) getPending(owner).then(setPendingDrops).catch(() => {});
    setStatus(queued ? queued + ' queued on this device.' : saved.length ? (saved.length === 1 ? 'Dropped one palette.' : `Dropped ${saved.length} palettes.`) : '');
    if (failures) setError(failures === 1 ? firstError : `${failures} photos couldn’t be dropped. ${firstError}`);
    if (!retry && files.length === 1 && saved.length) added(saved[0], true);
    else if (saved.length) added(saved.at(-1), false, false, true);
  }

  processPending.current = items => dropFiles(items.map(item => item.file), items);

  async function addColor(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const photo = await api('/photos', { method: 'POST', data: { note, colors: [{ hex, share: 1 }] } });
      setNote('');
      setColorForm(false);
      setStatus('Dropped one color.');
      added(photo, true, true);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  return <section className="quick-drop" aria-label="Quick drop" data-dragging={dragging}
    onDragEnter={event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      dragDepth.current++;
      setDragging(true);
    }}
    onDragOver={event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
    }}
    onDragLeave={() => {
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (!dragDepth.current) setDragging(false);
    }}
    onDrop={event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      dropFiles([...event.dataTransfer.files]);
    }}>
    <div className="quick-drop-content">
    <div className="panel-heading"><h2>Quick drop</h2></div>
    <div className="actions">
      <label className="button primary file-button"><Icon name="camera" /> Camera
        <input aria-label="Camera" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={pick} disabled={busy} />
      </label>
      <label className="button file-button"><Icon name="image" /> Gallery
        <input aria-label="Gallery" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={pick} disabled={busy} />
      </label>
      {!offlineOnly && <button type="button" aria-expanded={colorForm} onClick={() => setColorForm(!colorForm)}>Drop a color</button>}
    </div>
    {colorForm && <form className="drop-color-form" onSubmit={addColor}>
      <ColorPicker label="Color" value={hex} onChange={setHex} />
      <label>Note <small className="optional">Optional</small>
        <input value={note} maxLength={4000} onChange={event => setNote(event.target.value)} placeholder="Say it, or don’t…" /></label>
      <button type="submit" className="primary" disabled={busy}>Drop color</button>
    </form>}
    {error && <p className="error" role="alert">{error}</p>}
    <p role="status">{status}</p>
    {duplicates.length > 0 && <div className="batch-progress"><p>These photos are already in your journal.</p>
      <ul>{duplicates.map(item => <li key={item.id}><span>{item.file.name}</span>
        <button type="button" disabled={busy} onClick={() => dropFiles([item.file], [{ ...item, allowDuplicate: true }])}>Keep duplicate</button>
        <button className="link" type="button" disabled={busy} onClick={async () => {
          await removePending(item.id).catch(() => {});
          setPendingDrops(current => current.filter(row => row.id !== item.id));
          setDuplicates(current => current.filter(row => row.id !== item.id));
        }}>Skip</button>
      </li>)}</ul>
    </div>}
    {pendingDrops.length > 0 && <div className="actions"><p>{pendingDrops.length} pending on this device</p>
      {!offlineOnly && <button type="button" disabled={busy} onClick={() => processPending.current(pendingDrops)}>Sync pending</button>}
      <button type="button" disabled={busy} onClick={async () => {
        if (!window.confirm('Discard the pending photos stored on this device?')) return;
        try {
          for (const item of pendingDrops) await removePending(item.id);
          setPendingDrops([]);
        } catch (failure) { setError(failure.message); }
      }}>Discard pending photos</button>
    </div>}
    {batch.length > 0 && <div className="batch-progress">
      <strong>{batch.filter(item => item.status === 'Saved').length} of {batch.length} saved</strong>
      <ul>{batch.map(item => <li key={item.id}><span>{item.file.name}</span><small>{item.status}</small>
        {item.status === 'Failed' && <button className="link" type="button" disabled={busy} onClick={() => dropFiles([item.file], [item])}>Retry</button>}
      </li>)}</ul>
      {batch.some(item => ['Waiting', 'Failed'].includes(item.status)) && !busy && <button type="button" onClick={() => {
        const retry = batch.filter(item => ['Waiting', 'Failed'].includes(item.status));
        dropFiles(retry.map(item => item.file), retry);
      }}>Retry remaining</button>}
      {!busy && <button className="link" type="button" onClick={() => setBatch([])}>Dismiss upload summary</button>}
    </div>}
    {photos.length > 0 && <div className="today-drops">
      <div className="panel-heading"><h3>Recent drops</h3>
        {photos.length > 3 && <button type="button" className="recent-toggle" aria-expanded={expanded} aria-controls="recent-drops"
          onClick={() => setExpanded(current => !current)}>{expanded ? 'Show fewer' : 'Show more'} <Icon name={expanded ? 'up' : 'down'} /></button>}
      </div>
      <ul id="recent-drops" tabIndex={expanded ? 0 : undefined} aria-label="Recent palettes">{recent.map(photo => {
        const timestamp = photo.entry_at || photo.created_at;
        const taken = new Date(timestamp);
        return <li key={photo.id}>
          <PaletteStrip colors={photo.colors} />
          <time dateTime={timestamp}>{(taken.toDateString() === today ? time : date).format(taken)}</time>
          <button type="button" className="link" onClick={() => say(photo, 'note')}>{(photo.note ?? photo.note_preview) || '+ Say something'}</button>
        </li>;
      })}</ul>
    </div>}
    </div>
    {dragging && <div className="drop-target" aria-hidden="true"><span><Icon name="sparkle" /><Icon name="image" /><Icon name="sparkle" /></span>
      {busy ? 'Saving your drop…' : 'Drag and drop your images here'}</div>}
  </section>;
}

export function FeelingChips({ selected, change, options = moods }) {
  return <div className="one-tap-feelings" role="group" aria-label="Quick feelings">
    {options.map(mood => {
      const active = selected.some(value => value.toLowerCase() === mood.toLowerCase());
      return <button key={mood} type="button" aria-pressed={active} disabled={!active && selected.length >= 8}
        onClick={() => change(active ? selected.filter(value => value.toLowerCase() !== mood.toLowerCase())
          : mergeFeelings(selected, mood))}>{mood}</button>;
    })}
  </div>;
}

function FeelingSettings({ controls, selected, update }) {
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pendingControls, setPendingControls] = useState(null);
  const shown = pendingControls || controls;
  const hidden = shown?.hidden_feelings || [];
  const pinned = shown?.pinned_feelings || [];
  const key = name => name.trim().toLowerCase();
  const contains = (values, name) => values.some(value => key(value) === key(name));
  const without = (values, name) => values.filter(value => key(value) !== key(name));

  async function save(hiddenFeelings, pinnedFeelings) {
    setPendingControls({ hidden_feelings: hiddenFeelings, pinned_feelings: pinnedFeelings });
    setBusy(true);
    setError('');
    try {
      update(await api('/profile/feelings', { method: 'PATCH', data: {
        hidden_feelings: hiddenFeelings, pinned_feelings: pinnedFeelings,
      } }));
      return true;
    } catch (failure) { setError(failure.message); return false; }
    finally { setPendingControls(null); setBusy(false); }
  }

  async function pin(name) {
    if (name.trim() && !contains(pinned, name) && await save(without(hidden, name), [...pinned, name.trim()])) setCustom('');
  }

  return <Disclosure icon="adjust" title="Customize feeling suggestions">
    <p>Choose which defaults appear and pin your own. This keeps feelings already on your palettes.</p>
    <Checks legend="Default suggestions" values={moods.map(value => ({ value, label: value }))}
      selected={moods.filter(name => !contains(hidden, name))} disabled={busy}
      onChange={values => {
        const omitted = moods.filter(name => !values.includes(name));
        save([...hidden.filter(name => !contains(moods, name)), ...omitted],
          pinned.filter(name => !contains(omitted, name)));
      }} />
    {pinned.length > 0 && <ul className="pinned-feelings" aria-label="Pinned feelings">{pinned.map(name => <li key={name}>
      <button type="button" disabled={busy} aria-label={'Unpin ' + name} onClick={() => save(hidden, without(pinned, name))}>
        {name} <Icon name="close" />
      </button>
    </li>)}</ul>}
    {selected.filter(name => !contains(moods, name) && !contains(pinned, name)).map(name =>
      <button type="button" key={name} disabled={busy || pinned.length >= 24} onClick={() => pin(name)}>Pin {name}</button>)}
    <form className="pin-feeling" onSubmit={event => { event.preventDefault(); pin(custom); }}>
      <label>Custom feeling<input value={custom} maxLength={40} onChange={event => setCustom(event.target.value)} /></label>
      <button type="submit" disabled={busy || !custom.trim() || contains(pinned, custom) || pinned.length >= 24}>Pin feeling</button>
    </form>
    {error && <p className="error" role="alert">{error}</p>}
  </Disclosure>;
}

export function SaySheet({ entry, pinned, focus, collections, updated, undo, more, dismiss, controls, updateControls }) {
  const [photo, setPhoto] = useState(entry);
  const [draftFeeling, setDraftFeeling] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const latest = useRef(entry);
  const stored = useRef(entry);
  const pending = useRef(Promise.resolve());
  const timer = useRef(null);
  const fields = new Set([...pinned, focus]);
  const hidden = controls?.hidden_feelings || [];
  const pinnedFeelings = controls?.pinned_feelings || [];
  const hiddenKeys = new Set(hidden.map(feeling => feeling.toLowerCase()));
  const pinnedKeys = new Set(pinnedFeelings.map(feeling => feeling.toLowerCase()));
  const suggestions = [...pinnedFeelings, ...moods.filter(feeling =>
    !hiddenKeys.has(feeling.toLowerCase()) && !pinnedKeys.has(feeling.toLowerCase()))];

  function flush() {
    clearTimeout(timer.current);
    const snapshot = latest.current;
    const previous = pending.current.catch(() => {});
    const task = previous.then(async () => {
      if (stored.current === snapshot) return;
      const { title, note, category, moods, caught, tags, collection_ids, colors } = snapshot;
      const result = await api('/photos/' + entry.id, { method: 'PATCH', data: {
        title, note, category, moods, caught, tags, collection_ids,
        colors: colors.map(({ hex, share }) => ({ hex, share })),
      } });
      stored.current = snapshot;
      updated(result);
    });
    pending.current = task;
    return task;
  }

  function field(key, value) {
    latest.current = { ...latest.current, [key]: value };
    setPhoto(latest.current);
    setError('');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => flush().catch(failure => setError(failure.message)), 400);
  }

  useEffect(() => () => {
    if (timer.current) flush().catch(() => {});
  }, []);

  async function finish(next) {
    setBusy(true);
    setError('');
    try {
      if (draftFeeling.trim()) field('moods', mergeFeelings(latest.current.moods, draftFeeling));
      await flush();
      next();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  return <ConfirmDialog className="say-sheet" title="Say something" description="Your palette is already saved." busy={busy}
    cancel={() => finish(dismiss)} preview={entry.image_url
      ? <img className="say-preview" src={entry.image_url} alt="Your dropped photo" />
      : <PaletteStrip colors={entry.colors} className="say-preview say-preview-colors" />}>
    <div className="say-fields">
    <FeelingChips selected={photo.moods} options={suggestions} change={value => field('moods', value)} />
    <Feelings values={photo.moods} draft={draftFeeling} setDraft={setDraftFeeling} defaults={[]}
      suggestions={suggestions} setValues={value => field('moods', value)} />
    <FeelingSettings controls={controls} selected={photo.moods} update={updateControls} />
    <label>Note<input data-dialog-focus value={photo.note}
      maxLength={4000} onChange={event => field('note', event.target.value)} placeholder="Say it, or don’t…" /></label>
    {fields.has('title') && <label>Title<input value={photo.title} maxLength={100}
      onChange={event => field('title', event.target.value)} /></label>}
    {fields.has('category') && <label>Category<input value={photo.category} maxLength={60}
      onChange={event => field('category', event.target.value)} /></label>}
    {fields.has('tags') && <label>Tags<input defaultValue={photo.tags.join(', ')}
      onChange={event => field('tags', event.target.value.split(',').map(tag => tag.trim()).filter(Boolean))} /></label>}
    {fields.has('collections') && (collections.length ? <Checks legend="Collections"
      values={collections.map(item => ({ value: item.id, label: item.name }))}
      selected={photo.collection_ids} onChange={value => field('collection_ids', value)} />
      : <p>Create a collection in Collections.</p>)}
    {fields.has('caught') && <Checks legend="What caught your eye?"
      values={observations.map(value => ({ value, label: value }))}
      selected={photo.caught} onChange={value => field('caught', value)} />}
    {error && <p className="error" role="alert">{error}</p>}
    </div>
    <div className="actions">
      {undo && <button type="button" className="link" disabled={busy} onClick={async () => {
        setBusy(true);
        setError('');
        clearTimeout(timer.current);
        timer.current = null;
        try { await pending.current.catch(() => {}); await undo(entry.id); }
        catch (failure) { setError(failure.message); }
        finally { setBusy(false); }
      }}>Undo drop</button>}
      <button type="button" disabled={busy} onClick={() => finish(more)}>Add more</button>
      <button type="button" className="primary" disabled={busy} onClick={() => finish(dismiss)}>Done</button>
    </div>
  </ConfirmDialog>;
}
