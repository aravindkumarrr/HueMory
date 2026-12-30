import { useEffect, useRef, useState } from 'react';
import { api, moods, observations } from './api';
import { Checks, ConfirmDialog, PaletteStrip } from './components';
import { Feelings, mergeFeelings } from './Feelings';
import { Icon } from './icons';
import { preparePhoto } from './photoInput';

const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

export function QuickDrop({ photos, added, say }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [colorForm, setColorForm] = useState(false);
  const [hex, setHex] = useState('#B03020');
  const [note, setNote] = useState('');
  const today = photos.filter(photo => new Date(photo.entry_at || photo.created_at).toDateString() === new Date().toDateString());

  async function pick(event) {
    const files = [...event.target.files];
    event.target.value = '';
    if (!files.length || busy) return;
    setBusy(true);
    setStatus('Dropping photos…');
    setError('');
    const saved = [];
    let failures = 0;
    let firstError = '';
    for (const file of files) {
      try {
        const { file: ready, takenAt } = await preparePhoto(file);
        const photo = await api('/photos/drop', { method: 'POST', data: ready,
          headers: takenAt ? { 'X-Capture-Date': takenAt } : undefined });
        saved.push(photo);
        added(photo, false);
      } catch (failure) {
        failures++;
        firstError ||= failure.message;
        if (failure.status === 401) break;
      }
    }
    setBusy(false);
    setStatus(saved.length ? (saved.length === 1 ? 'Dropped one palette.' : `Dropped ${saved.length} palettes.`) : '');
    if (failures) setError(failures === 1 ? firstError : `${failures} photos couldn’t be dropped. ${firstError}`);
    if (files.length === 1 && saved.length) added(saved[0], true);
    else if (saved.length) added(saved.at(-1), false, false, true);
  }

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

  return <section className="quick-drop" aria-label="Quick drop">
    <div className="panel-heading"><h2>Quick drop</h2></div>
    <div className="actions">
      <label className="button primary file-button"><Icon name="camera" /> Camera
        <input aria-label="Camera" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={pick} disabled={busy} />
      </label>
      <label className="button file-button"><Icon name="image" /> Gallery
        <input aria-label="Gallery" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={pick} disabled={busy} />
      </label>
      <button type="button" aria-expanded={colorForm} onClick={() => setColorForm(!colorForm)}>Drop a color</button>
    </div>
    {colorForm && <form className="drop-color-form" onSubmit={addColor}>
      <label>Color<input type="color" value={hex} onChange={event => setHex(event.target.value)} /></label>
      <label>Note <small className="optional">Optional</small>
        <input value={note} maxLength={4000} onChange={event => setNote(event.target.value)} placeholder="Say it, or don’t…" /></label>
      <button type="submit" className="primary" disabled={busy}>Drop color</button>
    </form>}
    {error && <p className="error" role="alert">{error}</p>}
    <p role="status">{status}</p>
    {today.length > 0 && <div className="today-drops">
      <h3>Today</h3>
      <ul>{today.map(photo => <li key={photo.id}>
        <PaletteStrip colors={photo.colors} />
        <time dateTime={photo.entry_at || photo.created_at}>{time.format(new Date(photo.entry_at || photo.created_at))}</time>
        <button type="button" className="link" onClick={() => say(photo, 'note')}>{(photo.note ?? photo.note_preview) || '+ Say something'}</button>
      </li>)}</ul>
    </div>}
  </section>;
}

export function FeelingChips({ selected, change }) {
  return <div className="one-tap-feelings" role="group" aria-label="Quick feelings">
    {moods.map(mood => {
      const active = selected.some(value => value.toLowerCase() === mood.toLowerCase());
      return <button key={mood} type="button" aria-pressed={active} disabled={!active && selected.length >= 8}
        onClick={() => change(active ? selected.filter(value => value.toLowerCase() !== mood.toLowerCase())
          : mergeFeelings(selected, mood))}>{mood}</button>;
    })}
  </div>;
}

export function SaySheet({ entry, pinned, focus, collections, updated, undo, more, dismiss }) {
  const [photo, setPhoto] = useState(entry);
  const [draftFeeling, setDraftFeeling] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const latest = useRef(entry);
  const stored = useRef(entry);
  const pending = useRef(Promise.resolve());
  const timer = useRef(null);
  const fields = new Set([...pinned, focus]);
  const suggestions = entry.moods || [];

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
    cancel={() => finish(dismiss)}>
    <div className="say-fields">
    <FeelingChips selected={photo.moods} change={value => field('moods', value)} />
    <Feelings values={photo.moods} draft={draftFeeling} setDraft={setDraftFeeling}
      suggestions={suggestions} setValues={value => field('moods', value)} />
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
