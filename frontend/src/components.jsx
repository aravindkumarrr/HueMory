import { useEffect, useId, useRef, useState } from 'react';
import { Icon, IconButton } from './icons';

const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

export function JournalDate({ value }) {
  return <time dateTime={value}>{shortDate.format(new Date(value))}</time>;
}

export function Disclosure({ icon, title, description, children, open, onToggle }) {
  return <details className="disclosure" open={open} onToggle={onToggle}>
    <summary>
      {icon && <span className="disclosure-icon"><Icon name={icon} /></span>}
      <span className="disclosure-label"><strong>{title}</strong>{description && <small>{description}</small>}</span>
      <span className="disclosure-arrow"><Icon name="down" /></span>
    </summary>
    <div className="disclosure-body">{children}</div>
  </details>;
}

export function SelectField({ label, children, ...props }) {
  const id = useId();
  return <div className="select-field">
    <label htmlFor={id}>{label}</label>
    <span><select id={id} {...props}>{children}</select><Icon name="down" /></span>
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

export function ConfirmDialog({ title, description, cancel, busy, children, className = '' }) {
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
    <h2 id={id}>{title}</h2>
    <p id={id + '-description'}>{description}</p>
    {children}
  </dialog>;
}

export function PaletteStrip({ colors, className = '' }) {
  return (
    <div className={'palette-strip ' + className} role="img" aria-label={colors.map(
      color => color.hex + ' ' + formatShare(color.share),
    ).join(', ')}>
      {colors.map((color, index) => <span key={index}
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

export function Checks({ legend, values, selected, onChange }) {
  return <fieldset className="checks"><legend>{legend}</legend>
    <div>{values.map(({ value, label }) => <label key={value}>
      <input type="checkbox" checked={selected.includes(value)} onChange={event => {
        onChange(event.target.checked ? [...selected, value] : selected.filter(item => item !== value));
      }} />
      <span className="check-mark" aria-hidden="true"><Icon name="check" /></span>
      {label}
    </label>)}</div>
  </fieldset>;
}
