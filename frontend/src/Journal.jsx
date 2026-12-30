import { useState } from 'react';
import { api } from './api';
import { BulkPalettes } from './JournalTools';
import { JournalSearch } from './JournalSearch';
import { ConfirmDialog, Disclosure, EmptyState, HexList, JournalDate, PageHeader, PaletteStrip, SelectField } from './components';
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

export function PhotoGrid({ items, open, paged = true, limits, scope }) {
  const [limit, setLimit] = useState(() => limits?.current[scope] || 24);
  return <><div className="photo-grid">{(paged ? items.slice(0, limit) : items).map(photo => <article key={photo.id}>
    <button className="photo-entry" onClick={() => open(photo)}>
      {photo.thumbnail_url ? <img loading="lazy" src={photo.thumbnail_url} alt="" />
        : <div aria-hidden="true" className="color-only-preview"><PaletteStrip names={photo.color_names} colors={photo.colors} /></div>}
      <div aria-hidden="true"><PaletteStrip names={photo.color_names} colors={photo.colors} /></div>
      <span className="entry-info"><span className="entry-title">{photo.title}</span>
        <small><JournalDate value={photo.entry_at || photo.created_at} />{photo.moods.length ? ' · ' + photo.moods.join(' · ') : ''}</small>
      </span>
      <span className="entry-arrow"><Icon name="next" /></span>
    </button>
  </article>)}</div>
    {paged && items.length > limit && <button type="button" className="more-results" onClick={() => {
      if (limits) limits.current[scope] = limit + 24;
      setLimit(limit + 24);
    }}>Show more palettes</button>}
  </>;
}

function BoardGrid({ items, open }) {
  return <div className="board-grid">{items.map(board => {
    const cover = board.items.find(photo => photo.id === board.cover_id);
    const images = cover ? [cover] : board.items.slice(0, 3);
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

export function Journal({ photos, selected, choose, open, explore, quick, accent, searchState, setSearchState,
  searchCache, collections, limits, navigate, changed }) {
  const [bulk, setBulk] = useState(false);
  const [previousMemory, setPreviousMemory] = useState(null);
  const boards = groupFeelings(photos);
  const board = selected === null ? null : boards.find(item => item.id === selected);
  const current = board?.items || photos;
  const change = patch => setSearchState(previous => ({ ...previous, ...patch }));
  const close = () => {
    searchCache.current = null;
    change({ active: false, q: '', color: '', family: '', showColor: false, filters: {} });
    requestAnimationFrame(() => document.querySelector('.search-launch')?.focus());
  };

  return <section>
    <PageHeader title={board?.name || 'Journal'}
      back={board && <IconButton icon="back" label="Back to feelings" onClick={() => choose(null)} />}>
      <div className="heading-actions">
        {board?.id ? <IconButton icon="list" label={'More palettes that feel ' + board.name} onClick={() => explore({ kind: 'mood', id: board.name })} />
          : <Disclosure icon="list" title="Journal tools" className="journal-tools">
            <div className="journal-tool-actions">
              <button type="button" onClick={() => navigate('/favorites')}>Favorites</button>
              <button type="button" onClick={() => navigate('/trash')}>Recently deleted</button>
              <button type="button" onClick={() => navigate('/recaps')}>Recaps</button>
              <button type="button" disabled={!photos.length} onClick={() => setBulk(true)}>Manage palettes</button>
              <button type="button" disabled={!photos.some(photo => !photo.private_memory && new Date(photo.entry_at || photo.created_at) < Date.now() - 86400000)}
                onClick={() => {
                  const eligible = photos.filter(photo => photo.id !== previousMemory && !photo.private_memory &&
                    new Date(photo.entry_at || photo.created_at) < Date.now() - 86400000);
                  const result = eligible[Math.floor(Math.random() * eligible.length)] || photos.find(photo => photo.id === previousMemory);
                  if (result) { setPreviousMemory(result.id); open(result); }
                }}>Rediscover a palette</button>
            </div>
          </Disclosure>}
      </div>
    </PageHeader>
    <div className="search-tools search-launchers" role="search" aria-label="Journal search shortcuts">
      <button className="search-launch" type="button" onClick={() => change({ active: true })}><Icon name="search" />
        {board ? 'Search this feeling' : 'Search feelings, notes, or color names'}
      </button>
      <IconButton icon="color" label="Search by color" text onClick={() => change({ active: true, showColor: true })} />
    </div>
    <div hidden={searchState.active}>{quick}</div>
    {!board && <div className="journal-tabs" aria-label="Journal layout">
      <button aria-pressed={searchState.all} onClick={() => change({ all: true })}><Icon name="image" /> All palettes</button>
      <button aria-pressed={!searchState.all} onClick={() => change({ all: false })}><Icon name="boards" /> By feeling</button>
    </div>}
    {board || searchState.all ? <PhotoGrid key={selected ?? 'all'} items={current} open={open} limits={limits} scope={'journal:' + selected} />
      : <BoardGrid items={boards} open={choose} />}
    {!photos.length && <EmptyState icon="journal" title="Your first palette goes here">Add a photo to start collecting the colors you notice.</EmptyState>}
    {bulk && <BulkPalettes items={current} collections={collections} changed={changed} close={() => setBulk(false)} />}
    {searchState.active && <JournalSearch state={searchState} change={change} close={close} board={board} accent={accent}
      open={open} photos={photos} collections={collections} cache={searchCache} />}
  </section>;
}

export function Collections({ collections, photos, selected, choose, open, save, remove, addToCollection, limits, customize, collectionView }) {
  const [form, setForm] = useState(null);
  const [name, setName] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState([]);
  const [pickerLimit, setPickerLimit] = useState(24);
  const [filter, setFilter] = useState(() => collectionView.current[selected]?.filter || '');
  const [sort, setSort] = useState(() => collectionView.current[selected]?.sort || 'newest');
  const boards = [...collections].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
    (a.rank || 0) - (b.rank || 0) || a.name.localeCompare(b.name))
    .map(item => ({ ...item, items: photos.filter(photo => photo.collection_ids.includes(item.id)) }));
  const collection = boards.find(item => item.id === selected);
  const visible = collection?.items.filter(item => [item.title, ...item.moods].join(' ').toLowerCase().includes(filter.toLowerCase())) || [];
  if (sort === 'oldest') visible.reverse();
  if (sort === 'title') visible.sort((a, b) => a.title.localeCompare(b.title));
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
    <PageHeader title={collection?.name || 'Collections'}
      back={collection && <IconButton icon="back" label="Back to collections" disabled={busy} onClick={() => { show(null); choose(null); }} />}>
      <div className="heading-actions">
        {collection ? <>
          <IconButton icon="plus" text className="primary" label="Add palettes" onClick={() => {
            setQuery(''); setPicked([]); setPickerLimit(24); setError(''); setAdding(true);
          }} />
          <IconButton icon="edit" text label="Rename collection" disabled={busy} onClick={() => show('edit')} />
          <IconButton icon="trash" label="Delete collection" disabled={busy} onClick={() => { show(null); setConfirm(true); }} />
        </> : <IconButton icon="plus" text className="primary" label="New collection" onClick={() => show('new')} />}
      </div>
    </PageHeader>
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
      <Disclosure icon="adjust" title="Collection settings" description={collection.items.length + ' palettes'}>
        <div className="form-fields">
          {collection.created_at && <p>Created <JournalDate value={collection.created_at} /></p>}
          <button type="button" aria-pressed={Boolean(collection.pinned)} disabled={busy}
            onClick={() => run(() => customize(collection.id, { pinned: !collection.pinned }))}>{collection.pinned ? 'Unpin collection' : 'Pin collection'}</button>
          <SelectField label="Cover palette" value={collection.cover_id || ''} onChange={event =>
            run(() => customize(collection.id, { cover_id: event.target.value || null }))}>
            <option value="">Automatic cover</option>{collection.items.map(item => <option value={item.id} key={item.id}>{item.title}</option>)}
          </SelectField>
          <form className="actions" onSubmit={event => {
            event.preventDefault();
            const rank = Number(new FormData(event.currentTarget).get('rank'));
            run(() => customize(collection.id, { rank }));
          }}>
            <label>Display order <small>Lower numbers appear first.</small><input name="rank" type="number" min={-10000} max={10000} defaultValue={collection.rank || 0} required /></label>
            <button type="submit" disabled={busy}>Set order</button>
          </form>
        </div>
      </Disclosure>
      <div className="actions collection-filters">
        <label>Filter collection<input type="search" value={filter} onChange={event => {
          collectionView.current[selected] = { sort, filter: event.target.value }; setFilter(event.target.value);
        }} /></label>
        <SelectField label="Sort collection" value={sort} onChange={event => {
          collectionView.current[selected] = { filter, sort: event.target.value }; setSort(event.target.value);
        }}>
          <option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="title">Alphabetical</option>
        </SelectField>
      </div>
      <PhotoGrid items={visible} open={open} limits={limits} scope={'collection:' + collection.id} />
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
    ['location', 'Location', photo.context?.location], ['weather', 'Weather', photo.context?.weather],
    ['time_of_day', 'Time of day', photo.context?.time_of_day], ['device', 'Device', photo.context?.device],
  ];
  const [history, setHistory] = useState(null);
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
    <PageHeader title={photo.title} back={<IconButton icon="back" label="Go back" disabled={busy} onClick={back} />}>
      <div className="heading-actions">
        <button type="button" aria-pressed={photo.favorite} onClick={async () => {
          try {
            updated(await api('/photos/' + photo.id + '/manage', { method: 'POST', data: { action: photo.favorite ? 'unfavorite' : 'favorite' } }));
          } catch (failure) { setError(failure.message); }
        }}>{photo.favorite ? 'Remove favorite' : 'Add to favorites'}</button>
        <IconButton icon="list" text label="More like this" disabled={busy} onClick={() => explore({ kind: 'photo', id: photo.id })} />
        <IconButton icon="edit" text className="primary" label="Edit palette" onClick={edit} disabled={busy} />
        <IconButton icon="trash" label="Delete palette" onClick={() => setConfirm(true)} disabled={busy} />
      </div>
    </PageHeader>
    <div className="editor-grid">
      <div>{photo.image_url && <div className="photo-mat"><img src={photo.image_url} alt={photo.description || 'Journal photograph'} className="detail-photo" /></div>}
        <div className={photo.image_url ? '' : 'color-only-preview'}><PaletteStrip names={photo.color_names} colors={photo.colors} /></div></div>
      <div className="entry-metadata">
        <div className="panel-heading"><h2>Palette</h2><JournalDate value={photo.entry_at || photo.created_at} /></div>
        <HexList colors={photo.colors} names={photo.color_names} />
        <Disclosure icon="reset" title="Edit history" onToggle={event => {
          if (event.currentTarget.open) api('/photos/' + photo.id + '/history').then(setHistory).catch(failure => setError(failure.message));
        }}>
          {history === null ? <p>Opening revisions…</p> : !history.length ? <p>No older revisions.</p> : <ul className="managed-list">{history.map(row => <li key={row.id}>
            <div><strong>{row.fields.title}</strong><p>{new Date(row.at).toLocaleString()}</p>{row.fields.note && <p>{row.fields.note.slice(0, 160)}</p>}</div>
            <button type="button" onClick={async () => {
              try {
                updated(await api('/photos/' + photo.id + '/history/' + row.id, { method: 'POST' }));
                setHistory(await api('/photos/' + photo.id + '/history'));
              } catch (failure) { setError(failure.message); }
            }}>Restore revision</button>
          </li>)}</ul>}
        </Disclosure>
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
        {confirm && <ConfirmDialog title="Move this palette to Recently deleted?" description="This permanently removes the palette and its photo from your journal."
          busy={busy} cancel={() => { setConfirm(false); setError(''); }}>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="actions"><button data-dialog-focus className="secondary" disabled={busy}
            onClick={() => { setConfirm(false); setError(''); }}>Keep palette</button>
          <button className="destructive" onClick={async () => {
            setError('');
            setBusy(true);
            try {
              await api('/photos/' + photo.id + '/manage', { method: 'POST', data: { action: 'trash' } });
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
