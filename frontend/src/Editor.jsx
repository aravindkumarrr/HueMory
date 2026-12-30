import { useEffect, useRef, useState } from 'react';
import { api, cropImage, encodeImage, observations } from './api';
import { ColorPicker, DatePicker } from './Pickers';
import { PageHeader, Checks, Disclosure, HexList, PaletteStrip, SelectField } from './components';
import { Feelings, mergeFeelings } from './Feelings';
import { Icon, IconButton } from './icons';
import { FeelingChips } from './QuickDrop';
import { clearDraft, readDraft, writeDraft } from './drafts';
import { entryNotePrompt, localDateInput, preparePhoto } from './photoInput';

const fullCrop = { left: 0, top: 0, right: 100, bottom: 100 };
const empty = { title: '', note: '', category: '', moods: [], caught: [], tags: [], collection_ids: [], colors: [] };
const handles = [
  ['top', 'left', 'Top left'], ['top', 'right', 'Top right'],
  ['bottom', 'left', 'Bottom left'], ['bottom', 'right', 'Bottom right'],
];
const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function point(event) {
  const rect = event.currentTarget.getBoundingClientRect();
  const clamp = value => Math.min(1, Math.max(0, value));
  return { x: clamp((event.clientX - rect.left) / rect.width), y: clamp((event.clientY - rect.top) / rect.height) };
}

function useImageUrl(blob) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return blob ? src : '';
}

function Cropper({ src, box, setBox, image }) {
  const start = useRef(null);
  const [control, setControl] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  function adjust(from, handle, dx, dy) {
    if (!handle) {
      dx = clamp(dx, -from.left, 100 - from.right);
      dy = clamp(dy, -from.top, 100 - from.bottom);
      return { left: from.left + dx, top: from.top + dy, right: from.right + dx, bottom: from.bottom + dy };
    }
    const [vertical, horizontal] = handle;
    return {
      ...from,
      [horizontal]: horizontal === 'left' ? clamp(from.left + dx, 0, from.right - 8)
        : clamp(from.right + dx, from.left + 8, 100),
      [vertical]: vertical === 'top' ? clamp(from.top + dy, 0, from.bottom - 8)
        : clamp(from.bottom + dy, from.top + 8, 100),
    };
  }

  function startDrag(event) {
    if (!event.isPrimary || event.button !== 0 || !image.current?.naturalWidth) return;
    const target = event.target.closest('[data-crop-handle]');
    const position = point(event);
    const inside = position.x * 100 >= box.left && position.x * 100 <= box.right
      && position.y * 100 >= box.top && position.y * 100 <= box.bottom;
    start.current = {
      position, box, pointer: event.pointerId, draw: !target && !inside,
      handle: target?.dataset.cropHandle?.split('-'),
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function drag(event) {
    if (start.current?.pointer !== event.pointerId) return;
    const end = point(event);
    const first = start.current;
    const dx = 100 * (end.x - first.position.x);
    const dy = 100 * (end.y - first.position.y);
    if (first.draw) {
      if (Math.abs(dx) < 8 || Math.abs(dy) < 8) return;
      setBox({ left: 100 * Math.min(first.position.x, end.x), right: 100 * Math.max(first.position.x, end.x),
        top: 100 * Math.min(first.position.y, end.y), bottom: 100 * Math.max(first.position.y, end.y) });
    } else {
      setBox(adjust(first.box, first.handle, dx, dy));
    }
  }

  function keyboard(event) {
    const direction = directions[event.key];
    if (!direction) return;
    event.preventDefault();
    const step = event.shiftKey ? 5 : 1;
    nudge(event.target.dataset.cropHandle?.split('-'), direction, step);
  }

  function nudge(handle, [x, y], step) {
    const next = adjust(box, handle, x * step, y * step);
    setBox(next);
    setAnnouncement(`Crop position ${Math.round(next.left)}% from the left, ${Math.round(next.top)}% from the top. ${Math.round(next.right - next.left)}% wide, ${Math.round(next.bottom - next.top)}% tall.`);
  }

  return <>
    <p className="muted crop-instructions" id="crop-instructions">Drag the corners to resize, or drag inside the frame to move it. You can also use the controls below.</p>
    <div className="crop-mat">
    <div className="crop-frame" role="group" aria-label="Crop photo" aria-describedby="crop-instructions"
      onPointerDown={startDrag} onPointerMove={drag} onPointerUp={event => {
      drag(event);
      start.current = null;
    }} onPointerCancel={() => { start.current = null; }} onKeyDown={keyboard}>
      <img ref={image} src={src} alt="Photo to crop" draggable="false" />
      <span className="crop-shade top" style={{ height: box.top + '%' }} />
      <span className="crop-shade bottom" style={{ height: (100 - box.bottom) + '%' }} />
      <span className="crop-shade left" style={{ top: box.top + '%', bottom: (100 - box.bottom) + '%', width: box.left + '%' }} />
      <span className="crop-shade right" style={{ top: box.top + '%', bottom: (100 - box.bottom) + '%', width: (100 - box.right) + '%' }} />
      <div className="crop-line" style={{
        left: box.left + '%', top: box.top + '%',
        right: (100 - box.right) + '%', bottom: (100 - box.bottom) + '%',
      }}>
        <button className="crop-move" type="button" aria-label="Move crop with arrow keys" />
        {handles.map(([vertical, horizontal, label]) => <button key={label}
          type="button" className={'crop-handle ' + vertical + ' ' + horizontal}
          data-crop-handle={vertical + '-' + horizontal} aria-label={label + ' crop handle, use arrow keys'} />)}
      </div>
    </div>
    </div>
    <div className="crop-tools">
      <Disclosure icon="adjust" title="Move or resize without dragging">
        <div className="crop-adjust">
          <SelectField label="Adjust" value={control} onChange={event => setControl(event.target.value)}>
            <option value="">Entire frame</option>
            {handles.map(([vertical, horizontal, label]) => <option key={label} value={vertical + '-' + horizontal}>{label} corner</option>)}
          </SelectField>
          <div className="actions" role="group" aria-label="Adjust crop position">
            {[['ArrowLeft', 'prev', 'left'], ['ArrowUp', 'up', 'up'], ['ArrowDown', 'down', 'down'], ['ArrowRight', 'next', 'right']]
              .map(([key, icon, label]) => <IconButton key={key} icon={icon} label={'Move ' + label}
                onClick={() => nudge(control ? control.split('-') : null, directions[key], 3)} />)}
          </div>
        </div>
      </Disclosure>
    </div>
    <span className="sr-only" role="status">{announcement}</span>
  </>;
}

function PhotoSampler({ src, selected, onSample, cancel }) {
  const image = useRef(null);
  const sampleButton = useRef(null);
  const [cursor, setCursor] = useState({ x: 0.5, y: 0.5 });
  useEffect(() => { if (selected !== null) sampleButton.current?.focus({ preventScroll: true }); }, [selected]);

  function sample({ x, y }) {
    const photo = image.current;
    if (!photo?.naturalWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d');
    context.drawImage(photo, Math.min(photo.naturalWidth - 1, Math.floor(x * photo.naturalWidth)),
      Math.min(photo.naturalHeight - 1, Math.floor(y * photo.naturalHeight)), 1, 1, 0, 0, 1, 1);
    const rgb = Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3);
    onSample('#' + rgb.map(channel => channel.toString(16).padStart(2, '0')).join('').toUpperCase());
  }

  return <div className="sampler">
    <img ref={image} src={src} alt="Cropped photo for this palette" draggable="false" />
    {selected !== null && <>
      <button ref={sampleButton} type="button" className="sample-photo" aria-label="Sample the photo"
        aria-describedby="sample-instructions" onClick={event => event.detail ? sample(point(event)) : sample(cursor)}
        onKeyDown={event => {
          if (event.key === 'Escape') { event.preventDefault(); cancel(); return; }
          if (!directions[event.key]) return;
          event.preventDefault();
          const [dx, dy] = directions[event.key];
          const step = event.shiftKey ? 0.1 : 0.015;
          const clamp = value => Math.min(1, Math.max(0, value));
          setCursor({ x: clamp(cursor.x + dx * step), y: clamp(cursor.y + dy * step) });
        }} />
      <div className="sample-cursor" aria-hidden="true" style={{ left: cursor.x * 100 + '%',
        top: cursor.y * 100 + '%' }} />
    </>}
  </div>;
}

export function Editor({ photo, collections, addCollection, done, cancel, suggestions, onDirty, draftKey }) {
  const [form, setForm] = useState(photo || empty);
  const [tags, setTags] = useState((photo?.tags || []).join(', '));
  const [original, setOriginal] = useState(null);
  const [cropped, setCropped] = useState(null);
  const [box, setBox] = useState(fullCrop);
  const [step, setStep] = useState(photo ? 'details' : 'upload');
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [collectionName, setCollectionName] = useState('');
  const [collectionError, setCollectionError] = useState('');
  const [tagError, setTagError] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [feelingDraft, setFeelingDraft] = useState('');
  const [entryAt, setEntryAt] = useState(photo ? localDateInput(photo.entry_at || photo.created_at) : '');
  const [ready, setReady] = useState(false);
  const [colorsOpen, setColorsOpen] = useState(false);
  const originalUrl = useImageUrl(original);
  const cropUrl = useImageUrl(cropped);
  const image = useRef(null);
  const heading = useRef(null);
  const previousStep = useRef(step);
  const errorMessage = useRef(null);
  const tagsField = useRef(null);
  const swatch = useRef(null);
  const dirtyDraft = useRef(false);
  const writes = useRef(Promise.resolve());
  const hasImage = Boolean(cropped || photo?.image_url);

  useEffect(() => {
    let active = true;
    readDraft(draftKey).then(snapshot => {
      if (!active || !snapshot) return;
      setForm(snapshot.form);
      setTags(snapshot.tags);
      setOriginal(snapshot.original);
      setCropped(snapshot.cropped);
      setBox(snapshot.box);
      setStep(snapshot.step);
      setFeelingDraft(snapshot.feelingDraft);
      setEntryAt(snapshot.entryAt);
    }).catch(() => {}).finally(() => { if (active) setReady(true); });
    return () => { active = false; };
  }, [draftKey]);

  useEffect(() => {
    if (!ready || !dirtyDraft.current) return;
    const snapshot = { form, tags, original, cropped, box, step, feelingDraft, entryAt };
    writes.current = writes.current.catch(() => {}).then(() => writeDraft(draftKey, snapshot));
    writes.current.catch(() => setError('This device couldn’t store the draft.'));
  }, [ready, form, tags, original, cropped, box, step, feelingDraft, entryAt, draftKey]);

  function markDirty() {
    dirtyDraft.current = true;
    onDirty();
  }

  useEffect(() => {
    if (previousStep.current === step) return;
    previousStep.current = step;
    heading.current?.focus();
  }, [step]);

  useEffect(() => { if (error) errorMessage.current?.focus(); }, [error]);
  useEffect(() => { if (ready) heading.current?.focus({ preventScroll: true }); }, [ready]);

  function change(key, value) {
    markDirty();
    setForm(current => ({ ...current, [key]: value }));
  }

  async function run(task, onError = setError) {
    setError('');
    setBusy(true);
    try {
      await task();
    } catch (failure) {
      onError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  function choose(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    markDirty();
    run(async () => {
      const { file: prepared, takenAt } = await preparePhoto(file);
      const clean = await api('/normalize', { method: 'POST', data: prepared });
      const colors = await api('/extract', { method: 'POST', data: clean });
      setOriginal(clean);
      setCropped(clean);
      setBox(fullCrop);
      if (takenAt) setEntryAt(localDateInput(takenAt));
      change('colors', colors);
      setStep('details');
    });
  }

  function adjustCrop() {
    if (original) { setStep('crop'); return; }
    if (!photo?.image_url) return;
    run(async () => {
      setOriginal(await api(photo.image_url.slice('/api'.length)));
      setBox(fullCrop);
      setStep('crop');
    });
  }

  function useCrop() {
    run(async () => {
      if (!image.current?.naturalWidth) throw new Error('Wait for the photo to finish loading.');
      const crop = await cropImage(image.current, box);
      const colors = await api('/extract', { method: 'POST', data: crop });
      change('colors', colors);
      setSelected(null);
      setCropped(crop);
      setStep('details');
    });
  }

  function save(event) {
    event.preventDefault();
    const tagList = tags.split(',').map(tag => tag.trim()).filter(Boolean);
    if (tagList.length > 20 || tagList.some(tag => tag.length > 60)) {
      setTagError('Use up to 20 tags, with no more than 60 characters per tag.');
      setDetailsOpen(true);
      requestAnimationFrame(() => tagsField.current?.focus());
      return;
    }
    run(async () => {
      const { title, note, category, caught, collection_ids, colors } = form;
      const feelings = mergeFeelings(form.moods, feelingDraft);
      const data = { title: title.trim(), note, category, moods: feelings, caught, collection_ids,
        description: form.description || '', context: form.context || {},
        colors: colors.map(({ hex, share }) => ({ hex, share })),
        tags: tagList };
      if (entryAt) {
        const original = photo?.entry_at || photo?.created_at;
        if (!original || localDateInput(original) !== entryAt) data.entry_at = new Date(entryAt).toISOString();
      }
      if (cropped) data.image = await encodeImage(cropped);
      const saved = await api(photo ? '/photos/' + photo.id : '/photos', {
        method: photo ? 'PATCH' : 'POST', data,
      });
      dirtyDraft.current = false;
      await writes.current.catch(() => {});
      await clearDraft(draftKey).catch(() => {});
      done(saved);
    });
  }

  function stopSampling() {
    setSelected(null);
    swatch.current?.focus({ preventScroll: true });
  }

  function sampled(hex) {
    const colors = form.colors;
    if (selected === colors.length) {
      const share = 1 / (colors.length + 1);
      change('colors', [...colors.map(color => ({ ...color, share: color.share * (1 - share) })), { hex, share }]);
    } else {
      change('colors', colors.map((color, index) => index === selected ? { hex, share: color.share } : color));
    }
    stopSampling();
  }

  function removeSwatch(index) {
    const colors = form.colors.filter((_, position) => position !== index);
    const total = colors.reduce((sum, color) => sum + color.share, 0);
    change('colors', colors.map(color => ({ ...color, share: color.share / total })));
    setSelected(null);
  }

  function moveSwatch(index, offset) {
    const colors = [...form.colors];
    [colors[index], colors[index + offset]] = [colors[index + offset], colors[index]];
    change('colors', colors);
    setSelected(null);
  }

  function createCollection() {
    if (busy || !collectionName.trim()) return;
    run(async () => {
      const collection = await addCollection(collectionName);
      markDirty();
      setForm(current => ({ ...current, collection_ids: [...current.collection_ids, collection.id] }));
      setCollectionError('');
      setCollectionName('');
    }, setCollectionError);
  }

  async function startOver() {
    dirtyDraft.current = false;
    onDirty(false);
    await writes.current.catch(() => {});
    await clearDraft(draftKey).catch(() => {});
    setForm(empty);
    setTags('');
    setFeelingDraft('');
    setOriginal(null);
    setCropped(null);
    setBox(fullCrop);
    setEntryAt('');
    setStep('upload');
  }

  if (!ready) return <p role="status">Opening editor…</p>;

  return <section className="editor">
    <PageHeader title={photo ? 'Edit palette' : 'New palette'} headingRef={heading}
      back={<IconButton icon="back" label="Go back" onClick={cancel} disabled={busy} />}>
      {!photo && step === 'details' && <button className="link" type="button" disabled={busy} onClick={startOver}>Start over</button>}
    </PageHeader>
    {error && <p ref={errorMessage} tabIndex={-1} className="error" role="alert">{error}</p>}
    {step === 'upload' && <div className="upload-section">
      <span className="empty-icon"><Icon name="image" /></span>
      <h2>Start with a photo</h2>
      <p>Capture a scene or choose one from your device.</p>
      <div className="actions">
        <label className="button primary file-button"><Icon name="camera" /> Take a photo
          <input aria-label="Take a photo" type="file" accept="image/jpeg,image/png,image/webp" capture="environment"
            disabled={busy} onChange={choose} /></label>
        <label className="button file-button"><Icon name="upload" /> Upload photo
          <input aria-label="Upload photo" type="file" accept="image/jpeg,image/png,image/webp"
            disabled={busy} onChange={choose} /></label>
      </div>
      <p className="muted upload-spec" role="status">{busy ? 'Preparing your photo…' : 'JPEG, PNG or WebP'}</p>
    </div>}
    {step === 'crop' && <div className="crop-section">
      <h2>Frame your scene</h2>
      <Cropper key={originalUrl} src={originalUrl} box={box} setBox={value => { setBox(value); markDirty(); }} image={image} />
      <div className="actions">
        <button className="primary" type="button" disabled={busy} onClick={useCrop}>
          {busy ? 'Extracting colors…' : 'Use crop & extract colors'}</button>
        <button className="link" type="button" disabled={busy} onClick={() => { setBox(fullCrop); markDirty(); }}>Use full photo</button>
        <button className="link" type="button" disabled={busy} onClick={() => setStep('details')}>Back to palette</button>
      </div>
    </div>}
    {step === 'details' && <form className="editor-grid palette-editor" onSubmit={save} aria-busy={busy}>
      <section className="editor-fields">
        <div className="panel-heading"><h2>Journal entry</h2></div>
        <div className="form-fields editor-essentials">
        <FeelingChips selected={form.moods} change={value => change('moods', value)} />
        <Feelings values={form.moods} draft={feelingDraft} setDraft={value => { setFeelingDraft(value); markDirty(); }}
          suggestions={suggestions} setValues={value => change('moods', value)} />
        <label>Note <small className="optional">Optional</small><textarea rows={3} maxLength={4000} value={form.note}
          placeholder={entryNotePrompt} onChange={event => change('note', event.target.value)} /></label>
        </div>
        <div className="editor-disclosures">
        <Disclosure icon="edit" title="Palette details" description="Title, category, tags, and observations"
          open={detailsOpen} onToggle={event => setDetailsOpen(event.currentTarget.open)}>
          <div className="form-fields">
            <div className="field-pair">
              <label>Title<input maxLength={100} value={form.title}
                onChange={event => change('title', event.target.value)} placeholder="Afternoon by the window" /></label>
              <label>Category<input value={form.category} maxLength={60} placeholder="Interiors"
                onChange={event => change('category', event.target.value)} /></label>
            </div>
            {hasImage && <label>Photo description <small className="optional">Optional</small>
              <textarea rows={2} maxLength={1000} value={form.description || ''}
                onChange={event => change('description', event.target.value)} /></label>}
            {form.colors.length > 0 && <SelectField label="Regenerate title from a subject color" value=""
              onChange={event => {
                const color = form.colors.find(swatch => swatch.hex === event.target.value);
                if (!color) return;
                const name = photo?.color_names?.[color.hex] || color.name || color.hex;
                change('title', (form.moods[0] ? form.moods[0] + ' · ' + name : name[0].toUpperCase() + name.slice(1)));
              }}>
              <option value="">Choose the color that best describes the subject</option>
              {form.colors.map(color => <option key={color.hex} value={color.hex}>{photo?.color_names?.[color.hex] || color.name || color.hex}</option>)}
            </SelectField>}
            <Disclosure icon="info" title="Photo context">
              <div className="form-fields">{[
                ['location', 'Location', 120], ['weather', 'Weather', 80], ['time_of_day', 'Time of day', 80], ['device', 'Device', 100],
              ].map(([key, label, size]) => <label key={key}>{label}<input value={form.context?.[key] || ''} maxLength={size}
                onChange={event => change('context', { ...form.context, [key]: event.target.value })} /></label>)}
              <label><input type="checkbox" checked={Boolean(form.context?.include_in_backup)}
                onChange={event => change('context', { ...form.context, include_in_backup: event.target.checked })} /> Include this context in backups</label></div>
            </Disclosure>
            <DatePicker value={entryAt} onChange={value => { setEntryAt(value); markDirty(); }} />
            <div><label htmlFor="palette-tags">Tags</label>
              <input id="palette-tags" ref={tagsField} value={tags} maxLength={1220} placeholder="linen, afternoon"
              aria-describedby={tagError ? 'tag-error' : 'tag-hint'} aria-invalid={tagError ? true : undefined}
              onChange={event => { setTags(event.target.value); setTagError(''); markDirty(); }} />
              <small id="tag-hint" className="field-hint">Separate tags with commas.</small>
              {tagError && <small id="tag-error" className="field-error">{tagError}</small>}
            </div>
            <Checks legend="What caught your eye?" values={observations.map(value => ({ value, label: value }))}
              selected={form.caught} onChange={value => change('caught', value)} />
          </div>
        </Disclosure>
        <Disclosure icon="boards" title="Collections" description={form.collection_ids.length
          ? form.collection_ids.length + ' selected' : 'Add this palette to a collection'}>
          <div className="form-fields">
            {collections.length > 0 && <Checks legend="Choose collections"
              values={collections.map(item => ({ value: item.id, label: item.name }))}
              selected={form.collection_ids} onChange={value => change('collection_ids', value)} />}
            <div className="collection-input">
              <label>New collection<input maxLength={80} value={collectionName} placeholder="Collection name"
                aria-invalid={collectionError ? true : undefined} aria-describedby={collectionError ? 'collection-error' : undefined}
                onChange={event => { setCollectionName(event.target.value); setCollectionError(''); }}
                onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  createCollection();
                } }} /></label>
              <IconButton icon="plus" label="Create collection"
                disabled={busy || !collectionName.trim()} onClick={createCollection} />
            </div>
            {collectionError && <p id="collection-error" className="field-error" role="alert">{collectionError}</p>}
          </div>
        </Disclosure>
        </div>
      </section>
      <section className="editor-photo">
        <div className="panel-heading">
          <h2>Photo & palette</h2>
          <div className="actions">
            {hasImage && <IconButton icon="crop" text label="Adjust crop" disabled={busy} onClick={adjustCrop} />}
          </div>
        </div>
        <PaletteStrip colors={form.colors} />
        <Disclosure icon="color" title="Adjust colors" open={colorsOpen}
          onToggle={event => { setColorsOpen(event.currentTarget.open); if (!event.currentTarget.open) setSelected(null); }}>
        {hasImage && colorsOpen && <div className="photo-mat"><PhotoSampler src={cropUrl || photo?.image_url} selected={selected} cancel={stopSampling}
          onSample={sampled} /></div>}
        <div className="actions"><IconButton icon="plus" text label="Add swatch" disabled={busy || form.colors.length >= 12}
          onClick={event => { swatch.current = event.currentTarget; setSelected(form.colors.length); }} /></div>
        {hasImage && <p className="muted" id="sample-instructions">{selected === null
          ? 'Select a swatch to replace its color with a point from the photo.'
          : 'Tap a point on the photo, or use the arrow keys and Enter to sample.'}</p>}
        {selected !== null && <ColorPicker label="Swatch color" value={form.colors[selected]?.hex || '#B03020'} onChange={sampled} />}
        <HexList colors={form.colors} names={photo?.color_names} selected={selected} onRemove={removeSwatch} onMove={moveSwatch}
          onSelect={(index, from) => { swatch.current = from; setSelected(selected === index ? null : index); }} />
        </Disclosure>
      </section>
        <div className="actions editor-save">
          <button className="secondary" type="button" disabled={busy} onClick={cancel}>Cancel</button>
          <button className="primary" disabled={busy} type="submit">{busy ? 'Working…' : 'Save palette'}</button>
        </div>
    </form>}
  </section>;
}
