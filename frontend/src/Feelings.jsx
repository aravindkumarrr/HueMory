import { useId, useState } from 'react';
import { moods } from './api';
import { Icon, IconButton } from './icons';

export function mergeFeelings(values, draft) {
  const name = draft.trim();
  if (!name || values.length >= 8 || values.some(value => value.toLowerCase() === name.toLowerCase())) return values;
  return [...values, name];
}

export function Feelings({ values, draft, setDraft, setValues, suggestions, defaults = moods }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const seen = new Set(values.map(value => value.toLowerCase()));
  const options = [...defaults, ...suggestions].filter(value => {
    const key = value.toLowerCase();
    if (seen.has(key) || !key.includes(draft.toLowerCase().trim())) return false;
    seen.add(key);
    return true;
  }).slice(0, 8);
  const show = open && values.length < 8 && options.length > 0;

  function add(name) {
    setValues(mergeFeelings(values, name));
    setDraft('');
    setActive(-1);
    setOpen(false);
  }

  return <div className="feelings-field">
    <label htmlFor={id}>Feeling <small className="optional">Optional</small></label>
    {values.length > 0 && <div className="feeling-chips">{values.map(value => <span key={value}>{value}
      <IconButton icon="close" label={'Remove feeling ' + value} onClick={() => setValues(values.filter(item => item !== value))} />
    </span>)}</div>}
    <div className="feeling-entry" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <Icon name="color" />
      <input id={id} role="combobox" autoComplete="off" aria-autocomplete="list" aria-expanded={show}
        aria-controls={show ? id + '-options' : undefined}
        aria-activedescendant={show && active >= 0 ? id + '-option-' + active : undefined}
        placeholder={values.length < 8 ? 'Type a feeling or choose one' : 'Eight feelings added'}
        maxLength={40} value={draft} disabled={values.length >= 8}
        aria-describedby={id + '-hint'}
        onFocus={() => setOpen(true)} onChange={event => {
          setDraft(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape' && open) {
            event.preventDefault();
            setOpen(false);
            setActive(-1);
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setOpen(true);
            setActive(index => Math.min(options.length - 1, Math.max(0, index + (event.key === 'ArrowDown' ? 1 : -1))));
          } else if (event.key === 'Enter') {
            event.preventDefault();
            if (show && active >= 0) add(options[active]);
            else if (draft.trim()) add(draft);
            else setOpen(true);
          }
        }} />
      <IconButton icon={draft.trim() ? 'plus' : 'down'} label={draft.trim() ? 'Add feeling' : 'Show suggested feelings'}
        aria-expanded={draft.trim() ? undefined : show}
        disabled={values.length >= 8} onMouseDown={event => event.preventDefault()}
        onClick={() => draft.trim() ? add(draft) : setOpen(value => !value)} />
      {show && <ul id={id + '-options'} role="listbox" aria-label="Suggested feelings">
        {options.map((value, index) => <li key={value} id={id + '-option-' + index} role="option"
          aria-selected={active === index} onMouseDown={event => event.preventDefault()} onClick={() => add(value)}>{value}</li>)}
      </ul>}
    </div>
    <small className="field-hint" id={id + '-hint'}>Choose a suggestion or press Enter to add your own.</small>
  </div>;
}
