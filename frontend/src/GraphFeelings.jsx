import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from './icons';
import { useMenu } from './useMenu';

export function GraphFeelings({ feelings, selected, change }) {
  const id = useId();
  const trigger = useRef(null);
  const search = useRef(null);
  const menu = useRef(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const options = feelings.filter(item => item.name.toLowerCase().includes(query.trim().toLowerCase()));
  useMenu(open, trigger, menu, () => setOpen(false), 336);
  useEffect(() => { if (open) search.current?.focus({ preventScroll: true }); }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  return <div className="graph-feeling-picker" onKeyDown={event => {
    if (open && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
  }}>
    <button type="button" className="graph-filter-trigger" ref={trigger} aria-expanded={open}
      aria-controls={id} onClick={() => { setQuery(''); setOpen(!open); }}>
      <Icon name="adjust" /> Feelings {selected.length > 0 && <span className="graph-filter-count">{selected.length} selected</span>}
      <Icon name="down" />
    </button>
    <section id={id} ref={menu} popover="manual" className="graph-filter-menu themed-menu" aria-label="Filter graph by feeling">
      <label className="unified-search"><Icon name="search" />
        <input type="search" ref={search} value={query} placeholder="Find a feeling" aria-label="Find a feeling"
          onChange={event => setQuery(event.target.value)} />
      </label>
      <div className="graph-feeling-options" role="group" aria-label="Show palettes with any selected feeling">
        {options.map(item => <button type="button" className="feeling-option" key={item.id}
          aria-pressed={selected.includes(item.id)} onClick={() => change(values => values.includes(item.id)
            ? values.filter(value => value !== item.id) : [...values, item.id])}>
          <span className="graph-feeling-check"><Icon name="check" /></span>
          <span>{item.name}</span><small aria-hidden="true">{item.items.length}</small>
        </button>)}
        {!options.length && <p className="status" role="status">No matching feelings.</p>}
      </div>
      <div className="graph-filter-actions">
        <button className="link" type="button" disabled={!selected.length} onClick={() => change([])}>Clear</button>
        <button className="primary" type="button" onClick={close}>Done</button>
      </div>
    </section>
  </div>;
}
