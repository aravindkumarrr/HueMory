import { useState } from 'react';
import { ConfirmDialog } from './components';
import { Icon } from './icons';

export function Commands({ close, navigate, search, collections, download }) {
  const [query, setQuery] = useState('');
  const actions = [
    ['Search journal', 'search', search], ['New palette', 'plus', () => navigate('/new')],
    ['Journal', 'journal', () => navigate('/journal')], ['Timeline', 'calendar', () => navigate('/timeline')],
    ['Color graph', 'graph', () => navigate('/graph')], ['Favorites', 'journal', () => navigate('/favorites')],
    ['Export journal', 'download', download],
    ...collections.map(item => ['Open ' + item.name, 'boards', () => navigate('/collections/' + item.id)]),
  ].filter(([name]) => name.toLowerCase().includes(query.trim().toLowerCase()));
  function run(task) { close(); task(); }
  return <ConfirmDialog title="Commands" description="Open with Alt + Shift + K. Press Escape to close." cancel={close}>
    <label>Find a command<input type="search" data-dialog-focus value={query} onChange={event => setQuery(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter' && actions.length) run(actions[0][2]); }} /></label>
    <ul className="command-results">{actions.map(([name, icon, task]) => <li key={name}>
      <button type="button" onClick={() => run(task)}><Icon name={icon} />{name}</button>
    </li>)}</ul>
    {!actions.length && <p role="status">No matching commands.</p>}
  </ConfirmDialog>;
}
