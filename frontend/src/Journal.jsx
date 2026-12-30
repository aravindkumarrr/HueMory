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
      const board = grouped.get(key) || { id: key, name: mood ?? 'No feeling yet', items: [] };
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
      <img loading="lazy" src={photo.thumbnail_url} alt="" />
      <div aria-hidden="true"><PaletteStrip colors={photo.colors} /></div>
      <span className="entry-info"><span className="entry-title">{photo.title}</span>
        <small><JournalDate value={photo.created_at} />{photo.moods.length ? ' · ' + photo.moods.join(' · ') : ''}</small>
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
        {images.length ? images.map(photo => <img key={photo.id} src={photo.thumbnail_url} alt="" loading="lazy" />) :
          <span className="muted"><Icon name="boards" /></span>}
      </div>
      <span className="entry-info"><span className="entry-title">{board.name}</span>
        <small>{count}</small>
      </span>
      <span className="entry-arrow"><Icon name="next" /></span>
    </button>;
  })}</div>;
}

export function Journal({ photos, selected, choose, open, explore, timeline }) {
  const [q, setQ] = useState('');
  const [color, setColor] = useState('');
  const [family, setFamily] = useState('');
  const [showColor, setShowColor] = useState(false);
  const [matches, setMatches] = useState(null);
  const [error, setError] = useState('');
  const [all, setAll] = useState(false);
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
        {board?.id && <IconButton icon="graph" label={'Explore ' + board.name + ' in the graph'}
          onClick={() => explore({ kind: 'mood', id: board.name })} />}
        <IconButton icon="calendar" text label="Timeline" onClick={timeline} />
      </div>
    </div>
    <div className="search-tools" role="search" aria-label="Search journal">
    <div className="search-line">
      <label className="unified-search"><Icon name="search" />
        <input type="search" aria-label="Find a palette" value={q} maxLength={200}
          placeholder={board ? 'Search this feeling' : 'Search feelings, notes, or color names'}
          onChange={event => setQ(event.target.value)} />
      </label>
      <IconButton icon="color" label="Search by color" text aria-expanded={showColor} aria-pressed={Boolean(color || family)}
        aria-controls={showColor ? 'journal-color-filters' : undefined} onClick={() => setShowColor(!showColor)} />
      {filtering && <IconButton icon="close" label="Clear search" onClick={() => { setQ(''); setColor(''); setFamily(''); }} />}
    </div>
    {showColor && <div className="color-filters" id="journal-color-filters">
      <label>Pick a nearby color<input type="color" value={color || '#B03020'}
        onInput={event => setColor(event.target.value)} /></label>
      {color && <IconButton icon="close" label="Clear picked color" onClick={() => setColor('')} />}
      <SelectField label="Color family" value={family} onChange={event => setFamily(event.target.value)}>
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
        <button aria-pressed={!all} onClick={() => setAll(false)}><Icon name="boards" /> By feeling</button>
        <button aria-pressed={all} onClick={() => setAll(true)}><Icon name="image" /> All palettes</button>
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
        <img src={item.thumbnail_url} loading="lazy" alt="" />
        <span>{item.title}<small><JournalDate value={item.created_at} /></small></span>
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
        Open a palette and choose this collection under Edit palette.
      </EmptyState>}
    </> : <>
      <BoardGrid items={boards} open={choose} />
      {!boards.length && <EmptyState icon="boards" title="No collections yet">
        Create a collection to keep related palettes together.
      </EmptyState>}
    </>}
  </section>;
}

export function Detail({ photo, collections, edit, back, removed, explore }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [exportError, setExportError] = useState('');
  const [exporting, setExporting] = useState(false);
  const names = collections.filter(item => photo.collection_ids.includes(item.id)).map(item => item.name);
  const metadata = [
    ['Feeling', photo.moods.join(' · ')], ['Category', photo.category], ['Tags', photo.tags.join(', ')],
    ['What caught your eye', photo.caught.join(' · ')], ['Collections', names.join(', ')],
  ].filter(([, value]) => value);
  return <section className="detail">
    <div className="title-row">
      <IconButton icon="back" label="Go back" disabled={busy} onClick={back} />
      <h1>{photo.title}</h1>
      <div className="heading-actions">
        <IconButton icon="graph" text label="More like this" disabled={busy} onClick={() => explore({ kind: 'photo', id: photo.id })} />
        <IconButton icon="edit" text className="primary" label="Edit palette" onClick={edit} disabled={busy} />
        <IconButton icon="trash" label="Delete palette" onClick={() => setConfirm(true)} disabled={busy} />
      </div>
    </div>
    <div className="editor-grid">
      <div><div className="photo-mat"><img src={photo.image_url} alt={photo.title} className="detail-photo" /></div>
        <PaletteStrip colors={photo.colors} /></div>
      <div className="entry-metadata">
        <div className="panel-heading"><h2>Palette</h2><JournalDate value={photo.created_at} /></div>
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
        {photo.note && <p className="note">{photo.note}</p>}
        {metadata.length > 0 && <dl>{metadata.map(([label, value]) =>
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
        {!photo.note && !metadata.length && <p className="muted">This palette has no notes or details yet.</p>}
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
