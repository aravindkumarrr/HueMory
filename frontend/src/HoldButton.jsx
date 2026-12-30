import { useEffect, useRef, useState } from 'react';

const duration = 7000;

export function HoldButton({ disabled, onConfirm }) {
  const [holding, setHolding] = useState(false);
  const timer = useRef(null);

  function cancel() {
    clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  }

  useEffect(() => {
    const stop = () => { if (document.hidden) cancel(); };
    document.addEventListener('visibilitychange', stop);
    window.addEventListener('blur', cancel);
    return () => {
      clearTimeout(timer.current);
      document.removeEventListener('visibilitychange', stop);
      window.removeEventListener('blur', cancel);
    };
  }, []);

  function start() {
    if (disabled || timer.current !== null) return;
    setHolding(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      setHolding(false);
      onConfirm();
    }, duration);
  }

  return <button type="button" className="hold-delete" data-holding={holding} disabled={disabled}
    style={{ '--hold-duration': duration + 'ms' }} aria-label="Hold for 7 seconds to delete my account"
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.currentTarget.focus();
      event.currentTarget.setPointerCapture(event.pointerId);
      start();
    }}
    onPointerMove={event => {
      if (timer.current === null || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
      const box = event.currentTarget.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) cancel();
    }}
    onPointerUp={cancel} onPointerCancel={cancel} onLostPointerCapture={cancel} onBlur={cancel}
    onKeyDown={event => {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      event.preventDefault();
      if (!event.repeat) start();
    }}
    onKeyUp={event => {
      if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); cancel(); }
    }}
    onContextMenu={event => { if (holding) event.preventDefault(); }}>
    <span>{holding ? 'Keep holding…' : 'Hold for 7 seconds'}</span>
  </button>;
}
