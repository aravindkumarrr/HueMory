import { useEffect, useState } from 'react';
import { api } from './api';
import { ConfirmDialog, Disclosure, EmptyState, HexList, JournalDate, PaletteStrip, SelectField } from './components';
import { exportPalette } from './exports';
import { Icon, IconButton } from './icons';

export const families = ['black', 'white', 'grey', 'brown', 'pink', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple'];

export function groupFeelings(photos) {
  const grouped = new Map();
  for (const photo of photos) {
    for (const mood of photo.moods.length ? photo.moods : [null]) {
      const key = mood?.toLowerCase() || '';
      const board = grouped.get(key) || { id: key, name: mood ?? 'Unlabelled', items: [] };
      board.items.push(photo);
      grouped.set(key, board);
    }
  }
  return [...grouped.values()].sort((left, right) => {
    if (!left.id) return 1;
    if (!right.id) return -1;
    return left.name.localeCompare(right.name);
  });
}

export function PhotoGrid({ items, open, paged = true }) {
  const [limit, setLimit] = useState(24);
  return <><div className="photo-grid">{(paged ? items.slice(0, limit) : items).map(photo => <article key={photo.id}>
    <button className="photo-entry" onClick={() => open(photo)}>
      {photo.thumbnail_url ? <img loading="lazy" src={photo.thumbnail_url} alt="" />
        : <div aria-hidden="true" className="color-only-preview"><PaletteStrip colors={photo.colors} /></div>}
      <div aria-hidden="true"><PaletteStrip colors={photo.colors} /></div>
      <span className="entry-info"><span className="entry-title">{photo.title}</span>
        <small><JournalDate value={photo.entry_at || photo.created_at} />{photo.moods.length ? ' · ' + photo.moods.join(' · ') : ''}</small>
      </span>
      <span className="entry-arrow"><Icon name="next" /></span>
    </button>
  </article>)}</div>
    {paged && items.length > limit && <button type="button" className="more-results" onClick={() => setLimit(limit + 24)}>Show more palettes</button>}
  </>;
}

function BoardGrid({ items, open }) {
  return <div className="board-grid">{items.map(board => {
    const images = board.items.slice(0, 3);
    const count = board.items.length + (board.items.length === 1 ? ' palette' : ' palettes');
    return <button type="button" className="board-entry" key={board.id} onClick={() => open(board.id)}>
      <div className={'board-preview board-size-' + images.length}>
        {images.length ? images.map(photo => photo.thumbnail_url ? <img key={photo.id} src={photo.thumbnail_url} alt="" loading="lazy" />
          : <span key={photo.id} className="board-color" style={{ backgroundColor: photo.colors[0].hex }} />) :
          <span className="muted"><Icon name="boards" /></span>}
      </div>
      <span className="entry-info"><span className="entry-title">{board.name}</span>
        <small>{count}</small>
      </span>
      <span className="entry-arrow"><Icon name="next" /></span>
    </button>;
  })}</div>;
}

export function Journal({ photos, selected, choose, open, explore, timeline, quick, searchState, setSearchState }) {
  const { q, color, family, showColor, all } = searchState;
  const changeSearch = (key, value) => setSearchState(current => ({ ...current, [key]: value }));
  const [matches, setMatches] = useState(null);
  const [error, setError] = useState('');
  const [nextOffset, setNextOffset] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const filtering = Boolean(q.trim() || color || family);
  const boards = groupFeelings(photos);
  const board = selected === null ? null : boards.find(item => item.id === selected);
  const current = board?.items || photos;
  const params = new URLSearchParams();
  if (q.trim()) params.set('q', q.trim());
  if (color) params.set('color', color);
  if (family) params.set('family', family);
  if (board?.id) params.set('mood', board.name);
  if (board && !board.id) params.set('without_feeling', 'true');
  const search = params.toString();

  useEffect(() => {
    if (!filtering) return;
    const controller = new AbortController();
    setMatches(null);
    setNextOffset(null);
    setLoadingMore(false);
    setError('');
    const timer = setTimeout(async () => {
      try {
        const result = await api('/photos?' + search, { signal: controller.signal, paginated: true });
        setMatches(result.items);
        setNextOffset(result.next);
      } catch (failure) {
        if (failure.name !== 'AbortError') setError(failure.message);
      }
    }, 220);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [search, filtering, photos]);

  useEffect(() => {
    if (!loadingMore || !nextOffset) return;
    const controller = new AbortController();
    api('/photos?' + search + '&offset=' + nextOffset, { signal: controller.signal, paginated: true })
      .then(result => {
        setMatches(previous => [...previous, ...result.items]);
        setNextOffset(result.next);
        setLoadingMore(false);
      }).catch(failure => {
        if (failure.name !== 'AbortError') { setError(failure.message); setLoadingMore(false); }
      });
    return () => controller.abort();
  }, [loadingMore, search, nextOffset]);

  return <section>
    <div className="title-row">
      {board && <IconButton icon="back" label="Back to feelings" onClick={() => choose(null)} />}
      <h1>{board?.name || 'Your color journal'}</h1>
      <div className="heading-actions">
        {board?.id && <IconButton icon="list" label={'More palettes that feel ' + board.name}
          onClick={() => explore({ kind: 'mood', id: board.name })} />}
        <IconButton icon="calendar" text label="Timeline" onClick={timeline} />
      </div>
    </div>
    {quick}
    <div className="search-tools" role="search" aria-label="Search journal">
    <div className="search-line">
      <label className="unified-search"><Icon name="search" />
        <input type="search" aria-label="Find a palette" value={q} maxLength={200}
          placeholder={board ? 'Search this feeling' : 'Search feelings, notes, or color names'}
          onChange={event => changeSearch('q', event.target.value)} />
      </label>
      <IconButton icon="color" label="Search by color" text aria-expanded={showColor} aria-pressed={Boolean(color || family)}
        aria-controls={showColor ? 'journal-color-filters' : undefined} onClick={() => changeSearch('showColor', !showColor)} />
      {filtering && <IconButton icon="close" label="Clear search" onClick={() =>
        setSearchState(current => ({ ...current, q: '', color: '', family: '' }))} />}
    </div>
    {showColor && <div className="color-filters" id="journal-color-filters">
      <label>Pick a nearby color<input type="color" value={color || '#B03020'}
        onInput={event => changeSearch('color', event.target.value)} /></label>
      {color && <IconButton icon="close" label="Clear picked color" onClick={() => changeSearch('color', '')} />}
      <SelectField label="Color family" value={family} onChange={event => changeSearch('family', event.target.value)}>
        <option value="">Any family</option>{families.map(name => <option key={name} value={name}>{name}</option>)}
      </SelectField>
    </div>}
    </div>
    {filtering ? <>
      {error ? <p className="error" role="alert">{error}</p> : <p className={matches?.length === 0 ? 'sr-only' : 'muted results'} role="status">
        {matches === null ? 'Finding palettes…' : matches.length ? matches.length + ' matching ' +
          (matches.length === 1 ? 'palette' : 'palettes') : 'No matching palettes'}
      </p>}
      {!error && matches?.length === 0 ? <EmptyState icon="search" title="No matching palettes">
        Try another feeling, a word from your notes, or a different color.
      </EmptyState> : <PhotoGrid items={matches || []} open={open} paged={false} />}
      {nextOffset && <button className="more-results" type="button" disabled={loadingMore}
        onClick={() => setLoadingMore(true)}>{loadingMore ? 'Finding palettes…' : 'Load more matches'}</button>}
    </> : <>
      {!board && <div className="journal-tabs" aria-label="Journal layout">
        <button aria-pressed={all} onClick={() => changeSearch('all', true)}><Icon name="image" /> All palettes</button>
        <button aria-pressed={!all} onClick={() => changeSearch('all', false)}><Icon name="boards" /> By feeling</button>
      </div>}
      {board || all ? <PhotoGrid items={current} open={open} /> : <BoardGrid items={boards} open={choose} />}
      {photos.length === 0 && <EmptyState icon="journal" title="Your first palette goes here">
        Add a photo to start collecting the colors you notice.
      </EmptyState>}
    </>}
  </section>;
}

export function Collections({ collections, photos, selected, choose, open, save, remove, addToCollection }) {
  const [form, setForm] = useState(null);
  const [name, setName] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState([]);
  const [pickerLimit, setPickerLimit] = useState(24);
  const boards = collections.map(item => ({ ...item, items: photos.filter(photo => photo.collection_ids.includes(item.id)) }));
  const collection = boards.find(item => item.id === selected);
  const available = collection ? photos.filter(item => !item.collection_ids.includes(collection.id)
    && [item.title, ...item.moods, ...Object.values(item.color_names || {})].join(' ').toLowerCase()
      .includes(query.trim().toLowerCase())) : [];

  function show(type) {
    setForm(type);
    setName(type === 'edit' ? collection.name : '');
    setConfirm(false);
    setError('');
  }

  async function run(task) {
    setError('');
    setBusy(true);
    try { await task(); } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }

  return <section>
    <div className="title-row">
      {collection && <IconButton icon="back" label="Back to collections" disabled={busy} onClick={() => { show(null); choose(null); }} />}
      <h1>{collection?.name || 'Collections'}</h1>
      <div className="heading-actions">
        {collection ? <>
          <IconButton icon="plus" text className="primary" label="Add palettes" onClick={() => {
            setQuery(''); setPicked([]); setPickerLimit(24); setError(''); setAdding(true);
          }} />
          <IconButton icon="edit" text label="Rename collection" disabled={busy} onClick={() => show('edit')} />
          <IconButton icon="trash" label="Delete collection" disabled={busy} onClick={() => { show(null); setConfirm(true); }} />
        </> : <IconButton icon="plus" text className="primary" label="New collection" onClick={() => show('new')} />}
      </div>
    </div>
    {form && <form className="inline-management collection-input" onSubmit={event => {
      event.preventDefault();
      run(async () => {
        const result = await save(name, form === 'edit' ? collection.id : null);
        show(null);
        choose(result.id);
      });
    }}>
      <label>Collection name<input autoFocus required maxLength={80} value={name}
        onChange={event => setName(event.target.value)} /></label>
      <IconButton type="submit" icon="check" text className="primary" label="Save collection" disabled={busy} />
      <IconButton icon="close" label="Cancel" disabled={busy} onClick={() => show(null)} />
    </form>}
    {confirm && <ConfirmDialog title="Delete this collection?" description="Its palettes will stay in your journal."
      cancel={() => setConfirm(false)} busy={busy}>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button data-dialog-focus className="secondary" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
        <button className="destructive" disabled={busy} onClick={() => run(async () => {
          await remove(collection.id);
          setConfirm(false);
          choose(null);
        })}>Delete collection</button>
      </div>
    </ConfirmDialog>}
    {adding && collection && <ConfirmDialog title="Add palettes" description={`Choose existing palettes for ${collection.name}.`}
      busy={busy} cancel={() => { setAdding(false); setError(''); }}>
      <label>Find existing palettes<input data-dialog-focus type="search" value={query} onChange={event => {
        setQuery(event.target.value); setPickerLimit(24);
      }} /></label>
      {!available.length && <p className="status">No palettes to add.</p>}
      <div className="collection-picker">{available.slice(0, pickerLimit).map(item => <label key={item.id}>
        <input type="checkbox" checked={picked.includes(item.id)} disabled={busy || (picked.length >= 100 && !picked.includes(item.id))}
          onChange={event => setPicked(current => event.target.checked ? [...current, item.id] : current.filter(id => id !== item.id))} />
        {item.thumbnail_url ? <img src={item.thumbnail_url} loading="lazy" alt="" />
          : <span className="picker-color" aria-hidden="true" style={{ backgroundColor: item.colors[0].hex }} />}
        <span>{item.title}<small><JournalDate value={item.entry_at || item.created_at} /></small></span>
      </label>)}</div>
      {pickerLimit < available.length && <button type="button" onClick={() => setPickerLimit(pickerLimit + 24)}>Show more</button>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" disabled={busy} onClick={() => { setAdding(false); setError(''); }}>Cancel</button>
        <button type="button" className="primary" disabled={busy || !picked.length} onClick={() => run(async () => {
          await addToCollection(collection.id, picked);
          setAdding(false);
        })}>{busy ? 'Adding…' : picked.length ? `Add ${picked.length} ${picked.length === 1 ? 'palette' : 'palettes'}` : 'Add palettes'}</button>
      </div>
    </ConfirmDialog>}
    {error && !confirm && !adding && <p className="error" role="alert">{error}</p>}
    {collection ? <>
      <PhotoGrid items={collection.items} open={open} />
      {!collection.items.length && <EmptyState icon="boards" title="This collection is empty">
        Use the Add palettes button above to choose entries.
      </EmptyState>}
    </> : <>
      <BoardGrid items={boards} open={choose} />
      {!boards.length && <EmptyState icon="boards" title="No collections yet">
        Create a collection to keep related palettes together.
      </EmptyState>}
    </>}
  </section>;
}

export function Detail({ photo, collections, edit, back, removed, explore, say, updated }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [exportError, setExportError] = useState('');
  const [exporting, setExporting] = useState(false);
  const names = collections.filter(item => photo.collection_ids.includes(item.id)).map(item => item.name);
  const fields = [
    ['feeling', 'Feeling', photo.moods.join(' · ')], ['category', 'Category', photo.category], ['tags', 'Tags', photo.tags.join(', ')],
    ['caught', 'What caught your eye', photo.caught.join(' · ')], ['collections', 'Collections', names.join(', ')],
  ];
  const [privacyError, setPrivacyError] = useState('');
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const [privateMemory, setPrivateMemory] = useState(photo.private_memory);

  async function privacy(data) {
    if (data.private_memory !== undefined) setPrivateMemory(data.private_memory);
    setPrivacyBusy(true);
    setPrivacyError('');
    try { updated(await api('/photos/' + photo.id + '/privacy', { method: 'PATCH', data })); }
    catch (failure) { setPrivacyError(failure.message); setPrivateMemory(photo.private_memory); }
    finally { setPrivacyBusy(false); }
  }
  return <section className="detail">
    <div className="title-row">
      <IconButton icon="back" label="Go back" disabled={busy} onClick={back} />
      <h1>{photo.title}</h1>
      <div className="heading-actions">
        <IconButton icon="list" text label="More like this" disabled={busy} onClick={() => explore({ kind: 'photo', id: photo.id })} />
        <IconButton icon="edit" text className="primary" label="Edit palette" onClick={edit} disabled={busy} />
        <IconButton icon="trash" label="Delete palette" onClick={() => setConfirm(true)} disabled={busy} />
      </div>
    </div>
    <div className="editor-grid">
      <div>{photo.image_url && <div className="photo-mat"><img src={photo.image_url} alt={photo.title} className="detail-photo" /></div>}
        <div className={photo.image_url ? '' : 'color-only-preview'}><PaletteStrip colors={photo.colors} /></div></div>
      <div className="entry-metadata">
        <div className="panel-heading"><h2>Palette</h2><JournalDate value={photo.entry_at || photo.created_at} /></div>
        <HexList colors={photo.colors} names={photo.color_names} />
        <Disclosure icon="download" title="Export palette">
          <div className="actions">
            {[['png', 'Image card'], ['css', 'CSS variables'], ['figma', 'Figma tokens']].map(([format, label]) =>
              <button type="button" key={format} disabled={exporting} onClick={async () => {
                setExporting(true); setExportError('');
                try { await exportPalette(photo, format); }
                catch (failure) { setExportError(failure.message); }
                finally { setExporting(false); }
              }}>{label}</button>)}
          </div>
          {exportError && <p className="error" role="alert">{exportError}</p>}
        </Disclosure>
        {photo.note && <><p className="note">{photo.note}</p><button type="button" className="link" onClick={() => say('note')}>Edit note</button></>}
        <dl>{fields.filter(([, , value]) => value).map(([key, label, value]) =>
          <div key={key}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <div className="actions entry-add-fields">
          {!photo.note && <button type="button" onClick={() => say('note')}>+ Note</button>}
          {fields.filter(([, , value]) => !value).map(([key, label]) => <button key={key} type="button"
            onClick={() => say(key)}>+ {label}</button>)}
        </div>
        <div className="entry-privacy">
          <label><input type="checkbox" checked={privateMemory} disabled={privacyBusy}
            onChange={event => privacy({ private_memory: event.target.checked })} /> Don’t bring this back</label>
          {privacyError && <p className="error" role="alert">{privacyError}</p>}
          {(photo.note || photo.forget_at) && <Disclosure title="Let it go" description="Keep the colors and remove the note.">
            {photo.forget_at && <p role="status">Scheduled to clear after {new Date(photo.forget_at).toLocaleString()}.</p>}
            <div className="actions">
              <button type="button" disabled={privacyBusy} onClick={() => {
                if (window.confirm('Clear this note? The palette will stay in your journal.')) privacy({ forget: 'now' });
              }}>Clear note now</button>
              {photo.forget_at ? <button type="button" disabled={privacyBusy} onClick={() => privacy({ forget: 'cancel' })}>Keep note</button>
                : <button type="button" disabled={privacyBusy} onClick={() => privacy({ forget: 'tomorrow' })}>Clear after 24 hours</button>}
            </div>
          </Disclosure>}
        </div>
        {confirm && <ConfirmDialog title="Delete this palette?" description="This permanently removes the palette and its photo from your journal."
          busy={busy} cancel={() => { setConfirm(false); setError(''); }}>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="actions"><button data-dialog-focus className="secondary" disabled={busy}
            onClick={() => { setConfirm(false); setError(''); }}>Keep palette</button>
          <button className="destructive" onClick={async () => {
            setError('');
            setBusy(true);
            try {
              await api('/photos/' + photo.id, { method: 'DELETE' });
              removed();
            } catch (failure) {
              setError(failure.message);
              setBusy(false);
            }
          }} disabled={busy}>{busy ? 'Deleting…' : 'Delete permanently'}</button>
          </div>
        </ConfirmDialog>}
      </div>
    </div>
  </section>;
}
