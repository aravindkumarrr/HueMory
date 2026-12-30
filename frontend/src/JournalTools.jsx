import { useEffect, useState } from 'react';
import { api } from './api';
import { ConfirmDialog, EmptyState, JournalDate, PageHeader, PaletteStrip, SelectField } from './components';
import { PhotoGrid } from './Journal';

export function Trash({ restored, back }) {
  const [items, setItems] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api('/photos/trash').then(setItems).catch(failure => setError(failure.message)); }, []);
  async function act(item, erase) {
    setBusy(true);
    setError('');
    try {
      await api('/photos/' + item.id + (erase ? '/trash' : '/manage'), erase
        ? { method: 'DELETE' } : { method: 'POST', data: { action: 'restore' } });
      setItems(current => current.filter(photo => photo.id !== item.id));
      setConfirm(null);
      if (!erase) restored();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <section>
    <PageHeader title="Recently deleted" back={<button type="button" onClick={back}>Back</button>} />
    {error && <p className="error" role="alert">{error}</p>}
    {!items ? <p role="status">Opening recently deleted…</p> : !items.length
      ? <EmptyState icon="trash" title="Nothing recently deleted">Deleted palettes stay here for 30 days.</EmptyState>
      : <ul className="managed-list">{items.map(item => <li key={item.id}>
        <div><strong>{item.title}</strong><p>Recover until <JournalDate value={item.recover_until} /></p>
          <PaletteStrip colors={item.colors} names={item.color_names} /></div>
        <div className="actions">
          <button type="button" disabled={busy} onClick={() => act(item, false)}>Restore</button>
          <button type="button" disabled={busy} onClick={() => setConfirm(item)}>Delete permanently</button>
        </div>
      </li>)}</ul>}
    {confirm && <ConfirmDialog title="Delete this palette permanently?" description={confirm.title}
      busy={busy} cancel={() => setConfirm(null)}>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button type="button" disabled={busy} onClick={() => setConfirm(null)}>Cancel</button>
        <button className="destructive" type="button" disabled={busy} onClick={() => act(confirm, true)}>Delete permanently</button></div>
    </ConfirmDialog>}
  </section>;
}

export function Favorites({ photos, open }) {
  const favorites = photos.filter(photo => photo.favorite);
  return <section><PageHeader title="Favorites" />
    {favorites.length ? <PhotoGrid items={favorites} open={open} /> :
      <EmptyState icon="journal" title="No favorites yet">Add favorites from any palette’s detail page.</EmptyState>}
  </section>;
}

const actions = [
  ['add_collection', 'Add to collection'], ['remove_collection', 'Remove from collection'], ['add_tag', 'Add tag'],
  ['remove_tag', 'Remove tag'], ['exclude', 'Exclude from resurfacing'], ['export', 'Export selected'], ['trash', 'Move to Recently deleted'],
];

export function BulkPalettes({ items, close, collections, changed }) {
  const [picked, setPicked] = useState([]);
  const [action, setAction] = useState('add_collection');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const displayed = items.slice(0, 100);
  async function apply() {
    setBusy(true);
    setError('');
    try {
      if (action === 'export') {
        await api('/photos/index');
        const link = document.createElement('a');
        link.href = '/api/journal/export?' + new URLSearchParams({ ids: picked.join(',') });
        link.download = 'huemory-selection.zip';
        link.click();
      } else await api('/photos/bulk', { method: 'POST', data: { ids: picked, action, value } });
      changed();
      close();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <ConfirmDialog title="Manage palettes" description={items.length > 100 ? 'Choose up to the first 100 palettes in this view.' : 'Select palettes for a bulk action.'}
    busy={busy} cancel={close}>
    <div className="panel-heading"><p>{picked.length} selected</p>
      <button type="button" onClick={() => setPicked(picked.length === displayed.length ? [] : displayed.map(item => item.id))}>
        {picked.length === displayed.length ? 'Clear selection' : 'Select all shown'}
      </button></div>
    <div className="collection-picker">{displayed.map(item => <label key={item.id}>
      <input type="checkbox" checked={picked.includes(item.id)} onChange={event => setPicked(event.target.checked
        ? [...picked, item.id] : picked.filter(id => id !== item.id))} /><span>{item.title}</span>
    </label>)}</div>
    <SelectField label="Action" value={action} onChange={event => { setAction(event.target.value); setValue(''); setConfirm(false); }}>
      {actions.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </SelectField>
    {action.endsWith('collection') && <SelectField label="Collection" value={value} onChange={event => setValue(event.target.value)}>
      <option value="">Choose a collection</option>{collections.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </SelectField>}
    {action.endsWith('tag') && <label>Tag<input value={value} maxLength={60} onChange={event => setValue(event.target.value)} /></label>}
    {confirm && <p role="status">Move the selected palettes to Recently deleted? You can recover them for 30 days.</p>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions"><button type="button" disabled={busy} onClick={close}>Cancel</button>
      <button className={confirm ? 'destructive' : 'primary'} type="button"
        disabled={busy || !picked.length || ((action.endsWith('collection') || action.endsWith('tag')) && !value.trim())}
        onClick={() => action === 'trash' && !confirm ? setConfirm(true) : apply()}>{confirm ? 'Move to Recently deleted' : 'Apply'}</button>
    </div>
  </ConfirmDialog>;
}
