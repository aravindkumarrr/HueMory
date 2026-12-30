import { useEffect, useId, useRef, useState } from 'react';
import { Icon, IconButton } from './icons';

function toHsl(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const hi = Math.max(r, g, b), lo = Math.min(r, g, b);
  const d = hi - lo, l = (hi + lo) / 2;
  const h = !d ? 0 : hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [Math.round(h * 60) % 360, d ? Math.round(100 * d / (1 - Math.abs(2 * l - 1))) : 0, Math.round(100 * l)];
}

function toHex(h, s, l) {
  l /= 100;
  const a = s / 100 * Math.min(l, 1 - l);
  return '#' + [0, 8, 4].map(n => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0');
  }).join('');
}

const channels = [['Hue', 359], ['Saturation', 100], ['Lightness', 100]];

export function ColorPicker({ label, value, onChange }) {
  const id = useId();
  const trigger = useRef(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [hsl, setHsl] = useState(() => toHsl(value));
  const [error, setError] = useState('');
  useEffect(() => { if (!open) { setDraft(value); setHsl(toHsl(value)); } }, [value, open]);

  function update(next) {
    setHsl(next);
    setDraft(toHex(...next));
    setError('');
  }

  function point(event) {
    const box = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - box.left - box.width / 2;
    const y = event.clientY - box.top - box.height / 2;
    const h = Math.round(Math.atan2(x, -y) * 180 / Math.PI + 360) % 360;
    update([h, Math.round(Math.min(1, Math.hypot(x, y) / (box.width / 2)) * 100), hsl[2]]);
  }

  function close() {
    setOpen(false);
    setError('');
    trigger.current?.focus();
  }

  const angle = hsl[0] * Math.PI / 180;
  return <div className="styled-picker" onKeyDown={event => {
    if (open && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
  }}>
    <button type="button" className="picker-trigger" ref={trigger} aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => open ? close() : setOpen(true)}>
      <span className="picker-chip" style={{ backgroundColor: value }} /><span>{label}<small>{value.toUpperCase()}</small></span><Icon name="down" />
    </button>
    {open && <section id={id} className="picker-panel" aria-label={label}>
      <div className="color-picker-body">
        <div className="picker-wheel" aria-hidden="true" style={{ '--wheel-neutral': 'hsl(0 0% ' + hsl[2] + '%)' }}
          onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); point(event); }}
          onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) point(event); }}>
          <span style={{ left: 50 + Math.sin(angle) * hsl[1] / 2 + '%', top: 50 - Math.cos(angle) * hsl[1] / 2 + '%' }} />
        </div>
        <div className="color-channels">{channels.map(([name, max], index) => {
          const adjust = value => update(hsl.map((old, i) => i === index ? Math.max(0, Math.min(max, Number(value))) : old));
          return <div className="color-channel" key={name}>
            <label htmlFor={id + index}>{name}</label>
            <input type="range" id={id + index} value={hsl[index]} min={0} max={max} onChange={event => adjust(event.target.value)} />
            <input type="number" aria-label={name + ' value'} value={hsl[index]} min={0} max={max} onChange={event => adjust(event.target.value)} />
          </div>;
        })}</div>
      </div>
      <div className="picker-actions">
        <label>Hex<input value={draft} maxLength={7} onChange={event => {
          const next = event.target.value;
          setDraft(next);
          if (/^#[0-9a-f]{6}$/i.test(next)) setHsl(toHsl(next));
        }} /></label>
        {'EyeDropper' in window && <IconButton icon="color" label="Sample a screen color" onClick={async () => {
          try {
            const result = await new window.EyeDropper().open();
            setDraft(result.sRGBHex); setHsl(toHsl(result.sRGBHex));
          } catch (failure) { if (failure.name !== 'AbortError') setError('Screen sampling is unavailable here.'); }
        }} />}
        <button type="button" onClick={close}>Cancel</button>
        <button type="button" className="primary" onClick={() => {
          if (!/^#[0-9a-f]{6}$/i.test(draft)) { setError('Enter a six-digit hex color.'); return; }
          onChange(draft.toUpperCase()); close();
        }}>Use color</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </section>}
  </div>;
}

const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const dateLabel = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' });
const dayLabel = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
const shortTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

function localDay(date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

export function DatePicker({ value, onChange, label = 'Entry date' }) {
  const id = useId();
  const trigger = useRef(null);
  const grid = useRef(null);
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(() => value ? new Date(value) : new Date());
  const [day, setDay] = useState('');
  const [clock, setClock] = useState('');
  const [focusDay, setFocusDay] = useState(false);
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const last = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
  const validTime = /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(clock);
  const date = value ? new Date(value) : null;

  useEffect(() => {
    if (focusDay) {
      grid.current?.querySelector('[tabindex="0"]')?.focus();
      setFocusDay(false);
    }
  }, [cursor, focusDay]);

  function close() { setOpen(false); trigger.current?.focus(); }

  return <div className="styled-picker" onKeyDown={event => {
    if (open && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
  }}>
    <button type="button" ref={trigger} className="picker-trigger" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => {
        if (open) { close(); return; }
        const current = date || new Date();
        setCursor(current); setDay(localDay(current)); setClock(value?.slice(11, 16) || '12:00'); setOpen(true); setFocusDay(true);
      }}><Icon name="calendar" /><span>{label}<small>{date ? dateLabel.format(date) + ' · ' + shortTime.format(date) : 'Choose date and time'}</small></span><Icon name="down" /></button>
    {open && <section className="picker-panel date-picker" id={id} aria-label={label}>
      <div className="date-picker-heading">
        <IconButton icon="prev" label="Previous month" onClick={() => setCursor(new Date(first.getFullYear(), first.getMonth() - 1, 1))} />
        <strong aria-live="polite">{monthLabel.format(first)}</strong>
        <IconButton icon="next" label="Next month" onClick={() => setCursor(new Date(first.getFullYear(), first.getMonth() + 1, 1))} />
      </div>
      <div className="date-picker-grid" ref={grid} role="group" aria-label={monthLabel.format(first)}>
        {Array.from({ length: 7 }, (_, index) => <small key={'weekday' + index}>{dayLabel.format(new Date(2026, 0, 4 + index))}</small>)}
        {Array.from({ length: first.getDay() }, (_, index) => <span aria-hidden="true" key={'blank' + index} />)}
        {Array.from({ length: last }, (_, index) => {
          const current = new Date(first.getFullYear(), first.getMonth(), index + 1);
          const key = localDay(current);
          return <button key={key} type="button" aria-label={dateLabel.format(current)} aria-pressed={day === key}
            aria-current={localDay(new Date()) === key ? 'date' : undefined} tabIndex={cursor.getDate() === index + 1 ? 0 : -1}
            onClick={() => { setDay(key); setCursor(current); }}
            onKeyDown={event => {
              const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
              if (!step) return;
              event.preventDefault();
              setCursor(new Date(first.getFullYear(), first.getMonth(), index + 1 + step)); setFocusDay(true);
            }}>{index + 1}</button>;
        })}
      </div>
      <div className="picker-actions">
        <label>Time <small>24-hour</small><input value={clock} maxLength={5} placeholder="14:30" onChange={event => setClock(event.target.value)} /></label>
        <button type="button" onClick={close}>Cancel</button>
        <button type="button" className="primary" disabled={!validTime} onClick={() => { onChange(day + 'T' + clock); close(); }}>Use date</button>
      </div>
    </section>}
  </div>;
}
