import { Children, useEffect, useId, useRef, useState } from 'react';
import { Icon, IconButton } from './icons';
import { useMenu } from './useMenu';

const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

export function PageHeader({ title, back, children, headingRef, className = '' }) {
  useEffect(() => {
    document.title = title + ' | HueMory';
    return () => { document.title = 'HueMory'; };
  }, [title]);
  return <div className={'page-heading title-row ' + className}>
    {back}<h1 ref={headingRef} tabIndex={-1}>{title}</h1>{children}
  </div>;
}

export function JournalDate({ value }) {
  return <time dateTime={value}>{shortDate.format(new Date(value))}</time>;
}

export function Disclosure({ icon, title, description, children, open, onToggle, className = '' }) {
  return <details className={'disclosure ' + className} open={open} onToggle={onToggle}>
    <summary>
      {icon && <span className="disclosure-icon"><Icon name={icon} /></span>}
      <span className="disclosure-label"><strong>{title}</strong>{description && <small>{description}</small>}</span>
      <span className="disclosure-arrow"><Icon name="down" /></span>
    </summary>
    <div className="disclosure-body">{children}</div>
  </details>;
}

export function SelectField({ label, children, value, onChange, disabled }) {
  const id = useId();
  const trigger = useRef(null);
  const menu = useRef(null);
  const [open, setOpen] = useState(false);
  const options = Children.toArray(children).map(child => ({
    label: child.props.children, value: String(child.props.value ?? child.props.children),
    disabled: Boolean(child.props.disabled),
  }));
  const selected = options.find(option => option.value === String(value));
  useMenu(open, trigger, menu, () => setOpen(false), 175);
  useEffect(() => {
    if (open) {
      const buttons = [...menu.current.querySelectorAll('button:not(:disabled)')];
      (buttons.find(button => button.getAttribute('aria-selected') === 'true') || buttons[0])?.focus();
    }
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  return <div className="select-field">
    <label id={id + '-label'} htmlFor={id}>{label}</label>
    <button className="select-trigger" ref={trigger} id={id} type="button" disabled={disabled}
      aria-labelledby={id + '-label ' + id + '-value'} aria-haspopup="listbox" aria-expanded={open} aria-controls={id + '-options'}
      onClick={() => setOpen(!open)} onKeyDown={event => {
        if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); setOpen(true); }
      }}>
      <span id={id + '-value'}>{selected?.label || 'Choose an option'}</span><Icon name="down" />
    </button>
    <div popover="manual" ref={menu} id={id + '-options'} role="listbox" aria-labelledby={id + '-label'}
      className="select-menu themed-menu" onBlur={event => {
        if (event.relatedTarget && !menu.current.contains(event.relatedTarget) && event.relatedTarget !== trigger.current) setOpen(false);
      }} onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
        const items = [...menu.current.querySelectorAll('button:not(:disabled)')];
        const current = items.indexOf(document.activeElement);
        const next = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: items.length - 1 }[event.key];
        if (next !== undefined) {
          event.preventDefault();
          items[Math.max(0, Math.min(next, items.length - 1))]?.focus();
        } else if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.altKey) {
          const matches = [...items.slice(current + 1), ...items.slice(0, current + 1)];
          matches.find(item => item.textContent.trim().toLowerCase().startsWith(event.key.toLowerCase()))?.focus();
        }
      }}>
      {options.map(option => <button key={option.value} type="button" role="option" disabled={option.disabled}
        aria-selected={option === selected} tabIndex={-1} onClick={() => {
          onChange?.({ target: { value: option.value } }); close();
        }}><span>{option.label}</span>{option === selected && <Icon name="check" />}</button>)}
    </div>
  </div>;
}

export function EmptyState({ icon, title, children, action, onAction }) {
  return <div className="empty-state">
    <span className="empty-icon"><Icon name={icon} /></span>
    <h2>{title}</h2>
    <p>{children}</p>
    {action && <button className="primary" onClick={onAction}>{action}</button>}
  </div>;
}

export function ConfirmDialog({ title, description, cancel, busy, children, className = '', preview }) {
  const id = useId();
  const dialog = useRef(null);
  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    element.showModal();
    element.querySelector('[data-dialog-focus]')?.focus();
    return () => {
      element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  return <dialog ref={dialog} className={'confirm-dialog ' + className} aria-labelledby={id} aria-describedby={id + '-description'}
    onCancel={event => { event.preventDefault(); if (!busy) cancel(); }}>
    {preview}
    <h2 id={id}>{title}</h2>
    <p id={id + '-description'}>{description}</p>
    {children}
  </dialog>;
}

export function PaletteStrip({ colors, names, className = '' }) {
  return (
    <div className={'palette-strip ' + className} role="img" aria-label={colors.map(
      color => (names?.[color.hex] || color.name || 'Color') + ', ' +
        new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 }).format(color.share),
    ).join(', ')}>
      {colors.map((color, index) => <span key={index} title={color.hex}
        style={{ backgroundColor: color.hex, flexGrow: color.share }} />)}
    </div>
  );
}

export function formatShare(share) {
  const percent = share * 100;
  return percent > 0 && percent < 0.1 ? '<0.1%' : percent.toLocaleString(undefined, {
    maximumFractionDigits: 1,
  }) + '%';
}

export function HexList({ colors, names, selected, onSelect, onRemove, onMove }) {
  const [message, setMessage] = useState('');

  async function copy(hex) {
    try {
      await navigator.clipboard.writeText(hex);
      setMessage(hex + ' copied.');
    } catch {
      setMessage('Select and copy the hex value manually.');
    }
  }

  return <>
    <ul className="hex-list" aria-label="Palette swatches">
      {colors.map((color, index) => <li key={index}>
        {onSelect ? <button type="button" className="sample-swatch" aria-pressed={selected === index}
          onClick={event => onSelect(index, event.currentTarget)} style={{ backgroundColor: color.hex }}
          aria-label={'Replace swatch ' + color.hex} /> :
          <span className="sample-swatch" style={{ backgroundColor: color.hex }} />}
        <div className="swatch-value">
          {(names?.[color.hex] || color.name) && <span className="swatch-name">{names?.[color.hex] || color.name}</span>}
          <code>{color.hex}</code><small>{formatShare(color.share)}</small>
        </div>
        <IconButton icon="copy" label={'Copy ' + color.hex} onClick={() => copy(color.hex)} />
        {onMove && <div className="swatch-controls">
          <IconButton icon="up" label={'Move swatch ' + (index + 1) + ' up'} onClick={() => onMove(index, -1)} disabled={index === 0} />
          <IconButton icon="down" label={'Move swatch ' + (index + 1) + ' down'} onClick={() => onMove(index, 1)} disabled={index === colors.length - 1} />
          <IconButton icon="close" label={'Remove swatch ' + (index + 1)} onClick={() => onRemove(index)} disabled={colors.length === 1} />
        </div>}
      </li>)}
    </ul>
    <div className={message ? 'status' : 'sr-only'} role="status">{message}</div>
  </>;
}

export function Checks({ legend, values, selected, onChange, disabled }) {
  return <fieldset className="checks" disabled={disabled}><legend>{legend}</legend>
    <div>{values.map(({ value, label }) => <label key={value}>
      <input type="checkbox" checked={selected.includes(value)} onChange={event => {
        onChange(event.target.checked ? [...selected, value] : selected.filter(item => item !== value));
      }} />
      <span className="check-mark" aria-hidden="true"><Icon name="check" /></span>
      {label}
    </label>)}</div>
  </fieldset>;
}
