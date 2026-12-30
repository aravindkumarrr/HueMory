import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { Disclosure, SelectField } from './components';
import { Icon, IconButton } from './icons';
import { ColorPicker, DatePicker } from './Pickers';
import { families, PhotoGrid } from './Journal';

export function JournalSearch({ state, change, close, board, accent, open, photos, collections, cache }) {
  const dialog = useRef(null);
  const [matches, setMatches] = useState(null);
  const [next, setNext] = useState(null);
  const [error, setError] = useState('');
  const [presets, setPresets] = useState([]);
  const [presetName, setPresetName] = useState('');
  const [presetMessage, setPresetMessage] = useState('');
  const [more, setMore] = useState(false);
  const [advanced, setAdvanced] = useState(() => Object.values(state.filters || {}).some(Boolean));
  const { q, color, family, showColor, filters = {} } = state;
  const params = new URLSearchParams();
  if (q.trim()) params.set('q', q.trim());
  if (color) params.set('color', color);
  if (family) params.set('family', family);
  if (board?.id) params.set('mood', board.name);
  if (board && !board.id) params.set('without_feeling', 'true');
  for (const [key, value] of Object.entries(filters)) {
    if (!value) continue;
    if (!key.startsWith('date_')) params.set(key, value);
    else if (!Number.isNaN(Date.parse(value))) params.set(key, new Date(value).toISOString());
  }
  const query = params.toString();
  const active = Boolean(q.trim() || color || family || Object.values(filters).some(Boolean));

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    api('/search-presets').then(setPresets).catch(() => {});
    if (cache.current?.query === query) element.querySelector('.search-results').scrollTop = cache.current.scroll;
    return () => element.close();
  }, []);

  useEffect(() => {
    if (cache.current?.query === query && cache.current.photos === photos) {
      const scroll = cache.current.scroll;
      setMatches(cache.current.items);
      setNext(cache.current.next);
      requestAnimationFrame(() => { const list = dialog.current?.querySelector('.search-results'); if (list) list.scrollTop = scroll; });
      return;
    }
    setMatches(null);
    setNext(null);
    setError('');
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api('/photos?' + query, { signal: controller.signal, paginated: true })
        .then(result => {
          setMatches(result.items); setNext(result.next);
          cache.current = { query, items: result.items, next: result.next, photos, scroll: 0 };
        })
        .catch(failure => { if (failure.name !== 'AbortError') setError(failure.message); });
    }, 160);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, photos]);

  function field(key, value) {
    change({ filters: { ...filters, [key]: value } });
  }

  return <dialog ref={dialog} className="journal-search" aria-label="Search journal" onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="journal-search-inner">
      <div className="search-line">
        <label className="unified-search"><Icon name="search" />
          <input autoFocus type="search" aria-label="Find a palette" value={q} maxLength={200} placeholder="Search feelings, notes, or colors"
            onChange={event => { if (!event.target.value && q && !color && !family && !Object.values(filters).some(Boolean)) close();
              else change({ q: event.target.value }); }} />
        </label>
        <IconButton icon="color" label="Search by color" aria-expanded={showColor} onClick={() => change({ showColor: !showColor })} />
        <IconButton icon="adjust" label="Advanced filters" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)} />
        <IconButton icon="close" label="Close and clear search" onClick={close} />
      </div>
      <div className="search-results" onScroll={event => { if (cache.current?.query === query) cache.current.scroll = event.currentTarget.scrollTop; }}>
        {showColor && <div className="color-filters">
          <ColorPicker label="Pick a nearby color" value={color || accent} onChange={value => change({ color: value })} />
          {color && <IconButton icon="close" label="Clear picked color" onClick={() => change({ color: '' })} />}
          <SelectField label="Color family" value={family} onChange={event => change({ family: event.target.value })}>
            <option value="">Any family</option>{families.map(name => <option key={name} value={name}>{name}</option>)}
          </SelectField>
        </div>}
        {advanced && <div className="search-advanced">
          <DatePicker label="From date" value={filters.date_from || ''} onChange={value => field('date_from', value)} />
          <DatePicker label="Through date" value={filters.date_to || ''} onChange={value => field('date_to', value)} />
          <SelectField label="Collection" value={filters.collection || ''} onChange={event => field('collection', event.target.value)}>
            <option value="">Any collection</option>{collections.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
          </SelectField>
          {['tag', 'category', 'feeling'].map(key => <label key={key}>{key[0].toUpperCase() + key.slice(1)}
            <input value={filters[key] || ''} maxLength={60} onChange={event => field(key, event.target.value)} /></label>)}
          <SelectField label="Entry type" value={filters.kind || ''} onChange={event => field('kind', event.target.value)}>
            <option value="">Any entry</option><option value="photo">Photo</option><option value="color">Color only</option>
          </SelectField>
          <SelectField label="Notes" value={filters.notes || ''} onChange={event => field('notes', event.target.value)}>
            <option value="">Any</option><option value="present">Has note</option><option value="empty">No note</option>
          </SelectField>
          <SelectField label="Resurfacing" value={filters.memory || ''} onChange={event => field('memory', event.target.value)}>
            <option value="">Any</option><option value="included">Included</option><option value="excluded">Excluded</option>
          </SelectField>
          <SelectField label="Sort" value={filters.sort || ''} onChange={event => field('sort', event.target.value)}>
            <option value="">Newest first</option><option value="oldest">Oldest first</option><option value="title">Alphabetical</option>
            <option value="edited">Recently edited</option><option value="viewed">Most recently viewed</option>
          </SelectField>
        </div>}
        <Disclosure icon="journal" title="Saved searches">
          {presets.map(item => <div key={item.id} className="actions">
            <button type="button" onClick={() => {
              const { q: term = '', color: hex = '', family: hue = '', ...rest } = item.settings;
              change({ q: term, color: hex, family: hue, filters: rest, showColor: Boolean(hex || hue) });
            }}>{item.name}</button>
            <IconButton icon="trash" label={'Delete saved search ' + item.name} onClick={async () => {
              try {
                await api('/search-presets/' + item.id, { method: 'DELETE' });
                setPresets(current => current.filter(row => row.id !== item.id));
              } catch (failure) { setPresetMessage(failure.message); }
            }} />
          </div>)}
          {active && <div className="actions"><label>Search name<input value={presetName} maxLength={60} onChange={event => setPresetName(event.target.value)} /></label>
            <button type="button" disabled={!presetName.trim()} onClick={async () => {
              try {
                const item = await api('/search-presets', { method: 'POST', data: {
                  name: presetName, settings: { q, color, family, ...filters },
                } });
                setPresets(current => [...current.filter(row => row.id !== item.id), item]);
                setPresetName(''); setPresetMessage('Search saved.');
              } catch (failure) { setPresetMessage(failure.message); }
            }}>Save current filters</button></div>}
          {presetMessage && <p role="status">{presetMessage}</p>}
        </Disclosure>
        {active && <button type="button" className="link" onClick={close}>Clear search</button>}
        {error ? <p className="error" role="alert">{error}</p> : <p className="status" role="status">{matches === null ? 'Finding palettes…' :
          matches.length ? matches.length + (next ? '+' : '') + ' matching palettes' : 'No results found'}</p>}
        <PhotoGrid items={matches || []} open={open} paged={false} />
        {next && <button type="button" className="more-results" disabled={more} onClick={async () => {
          setMore(true);
          try {
            const result = await api('/photos?' + query + '&offset=' + next, { paginated: true });
            if (cache.current?.query === query) {
              const items = [...cache.current.items, ...result.items];
              cache.current = { ...cache.current, items, next: result.next };
              setMatches(items); setNext(result.next);
            }
          } catch (failure) { setError(failure.message); }
          finally { setMore(false); }
        }}>{more ? 'Finding palettes…' : 'Load more matches'}</button>}
      </div>
    </div>
  </dialog>;
}
