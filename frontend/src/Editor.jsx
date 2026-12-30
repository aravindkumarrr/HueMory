import { useEffect, useRef, useState } from 'react';
import { api, cropImage, encodeImage, observations } from './api';
import { Checks, Disclosure, HexList, PaletteStrip, SelectField } from './components';
import { Feelings, mergeFeelings } from './Feelings';
import { Icon, IconButton } from './icons';

const fullCrop = { left: 0, top: 0, right: 100, bottom: 100 };
const initialCrop = { left: 5, top: 5, right: 95, bottom: 95 };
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

export function Editor({ photo, collections, addCollection, done, cancel, suggestions, onDirty }) {
  const [form, setForm] = useState(photo || empty);
  const [tags, setTags] = useState((photo?.tags || []).join(', '));
  const [original, setOriginal] = useState(null);
  const [cropped, setCropped] = useState(null);
  const [box, setBox] = useState(initialCrop);
  const [step, setStep] = useState(photo ? 'details' : 'upload');
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [collectionName, setCollectionName] = useState('');
  const [collectionError, setCollectionError] = useState('');
  const [tagError, setTagError] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [feelingDraft, setFeelingDraft] = useState('');
  const originalUrl = useImageUrl(original);
  const cropUrl = useImageUrl(cropped);
  const image = useRef(null);
  const heading = useRef(null);
  const previousStep = useRef(step);
  const errorMessage = useRef(null);
  const tagsField = useRef(null);
  const swatch = useRef(null);

  useEffect(() => {
    if (previousStep.current === step) return;
    previousStep.current = step;
    heading.current?.focus();
  }, [step]);

  useEffect(() => { if (error) errorMessage.current?.focus(); }, [error]);

  function change(key, value) {
    onDirty();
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
    onDirty();
    run(async () => {
      if (file.size > 12 * 1024 * 1024) throw new Error('Choose a photo under 12 MB.');
      const clean = await api('/normalize', { method: 'POST', data: file });
      setOriginal(clean);
      setBox(initialCrop);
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
        colors: colors.map(({ hex, share }) => ({ hex, share })),
        tags: tagList };
      if (!photo) data.image = await encodeImage(cropped);
      const saved = await api(photo ? '/photos/' + photo.id : '/photos', {
        method: photo ? 'PATCH' : 'POST', data,
      });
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
      onDirty();
      setForm(current => ({ ...current, collection_ids: [...current.collection_ids, collection.id] }));
      setCollectionError('');
      setCollectionName('');
    }, setCollectionError);
  }

  return <section className="editor">
    <div className="title-row"><IconButton icon="back" label="Go back" onClick={cancel} disabled={busy} />
      <h1 tabIndex={-1} ref={heading}>{photo ? 'Edit palette' : 'New palette'}</h1></div>
    {!photo && <ol className="editor-steps" aria-label="Palette creation progress">
      {[['upload', 'Photo', 'image'], ['crop', 'Crop', 'crop'], ['details', 'Palette', 'color']].map(([id, label, icon]) =>
        <li key={id} aria-current={step === id ? 'step' : undefined}><Icon name={icon} />{label}</li>)}
    </ol>}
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
      <p className="muted upload-spec" role="status">{busy ? 'Preparing your photo…' : 'JPEG, PNG or WebP · Up to 12 MB'}</p>
    </div>}
    {step === 'crop' && <div className="crop-section">
      <h2>Frame your scene</h2>
      <Cropper key={originalUrl} src={originalUrl} box={box} setBox={setBox} image={image} />
      <div className="actions">
        <button className="primary" type="button" disabled={busy} onClick={useCrop}>
          {busy ? 'Extracting colors…' : 'Use crop & extract colors'}</button>
        <button className="link" type="button" disabled={busy} onClick={() => setBox(fullCrop)}>Use full photo</button>
        <button className="link" type="button" disabled={busy} onClick={() => setStep('upload')}>Choose another photo</button>
      </div>
    </div>}
    {step === 'details' && <form className="editor-grid palette-editor" onSubmit={save} aria-busy={busy}>
      <section className="editor-photo">
        <div className="panel-heading">
          <h2>Photo & palette</h2>
          <div className="actions">
            {!photo && <IconButton icon="crop" text label="Adjust crop" disabled={busy} onClick={() => setStep('crop')} />}
            <IconButton icon="plus" text label="Add swatch" disabled={busy || form.colors.length >= 12}
              onClick={event => { swatch.current = event.currentTarget; setSelected(form.colors.length); }} />
          </div>
        </div>
        <div className="photo-mat"><PhotoSampler src={photo?.image_url || cropUrl} selected={selected} cancel={stopSampling}
          onSample={sampled} /></div>
        <PaletteStrip colors={form.colors} />
        <p className="muted" id="sample-instructions">{selected === null
          ? 'Select a swatch to replace its color with a point from the photo.'
          : 'Tap a point on the photo, or use the arrow keys and Enter to sample.'}</p>
        <HexList colors={form.colors} names={photo?.color_names} selected={selected} onRemove={removeSwatch} onMove={moveSwatch}
          onSelect={(index, from) => { swatch.current = from; setSelected(selected === index ? null : index); }} />
      </section>
      <section className="editor-fields">
        <div className="panel-heading"><h2>Journal entry</h2></div>
        <div className="form-fields editor-essentials">
        <Feelings values={form.moods} draft={feelingDraft} setDraft={value => { setFeelingDraft(value); if (value.trim()) onDirty(); }}
          suggestions={suggestions} setValues={value => change('moods', value)} />
        <label>Note <small className="optional">Optional</small><textarea rows={3} maxLength={4000} value={form.note}
          placeholder="What do you want to remember?" onChange={event => change('note', event.target.value)} /></label>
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
            <div><label htmlFor="palette-tags">Tags</label>
              <input id="palette-tags" ref={tagsField} value={tags} maxLength={1220} placeholder="linen, afternoon"
              aria-describedby={tagError ? 'tag-error' : 'tag-hint'} aria-invalid={tagError ? true : undefined}
              onChange={event => { setTags(event.target.value); setTagError(''); onDirty(); }} />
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
        <div className="actions editor-save">
          <button className="secondary" type="button" disabled={busy} onClick={cancel}>Cancel</button>
          <button className="primary" disabled={busy} type="submit">{busy ? 'Working…' : 'Save palette'}</button>
        </div>
      </section>
    </form>}
  </section>;
}
