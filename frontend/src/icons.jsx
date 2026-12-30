const shapes = {
  journal: <><path d="M5 4h15v16H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z"/><path d="M7 4v16M11 9h5m-5 4h5"/></>,
  boards: <><rect x="3" y="4" width="7" height="7" rx="1"/><rect x="14" y="4" width="7" height="7" rx="1"/><rect x="3" y="15" width="7" height="5" rx="1"/><rect x="14" y="15" width="7" height="5" rx="1"/></>,
  graph: <><circle cx="12" cy="12" r="3"/><circle cx="5" cy="5" r="2"/><circle cx="20" cy="6" r="2"/><circle cx="18" cy="20" r="2"/><path d="m6.5 6.5 3.4 3.4m4.6.2 3.8-3m-4.6 7.5 3.2 4"/></>,
  user: <><circle cx="12" cy="8" r="3.5"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></>,
  addUser: <><circle cx="9" cy="8" r="3.5"/><path d="M2 20a7 7 0 0 1 14 0m3-13v6m-3-3h6"/></>,
  plus: <path d="M12 5v14M5 12h14"/>,
  edit: <><path d="m4 15-.8 5.8L9 20l11-11-5-5L4 15Zm9-9 5 5"/><path d="M12 21h8"/></>,
  trash: <><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/></>,
  back: <path d="m11 6-6 6 6 6M5 12h14"/>,
  next: <path d="m9 6 6 6-6 6"/>,
  prev: <path d="m15 6-6 6 6 6"/>,
  close: <path d="m6 6 12 12M18 6 6 18"/>,
  down: <path d="m6 9 6 6 6-6"/>,
  search: <><circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4.5 4.5"/></>,
  list: <><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/></>,
  pause: <path d="M9 5v14m6-14v14"/>,
  play: <path d="M8 5v14l11-7Z"/>,
  lock: <><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v2"/></>,
  reset: <><path d="M4 10a8 8 0 1 1 1.2 7.5M4 4v6h6"/></>,
  check: <path d="m5 12 4 4L19 6"/>,
  logout: <><path d="M11 4H4v16h7m1-8h8m-4-4 4 4-4 4"/></>,
  login: <><path d="M13 4h7v16h-7m-9-8h11m-4-4 4 4-4 4"/></>,
  camera: <><path d="M4 7h4l2-3h4l2 3h4v13H4Z"/><circle cx="12" cy="13" r="3"/></>,
  upload: <><path d="M7 10l5-5 5 5m-5-5v10M4 15v5h16v-5"/></>,
  crop: <path d="M7 3v14h14M3 7h14v14"/>,
  color: <><path d="M12 3c2.7 4.2 6 7.7 6 11a6 6 0 1 1-12 0c0-3.3 3.3-6.8 6-11Z"/><path d="M9 15a3 3 0 0 0 3 3"/></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m4 16 5-5 4 4 3-3 5 5"/><circle cx="15.5" cy="8.5" r="1"/></>,
  adjust: <><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2" fill="var(--surface, white)"/><circle cx="15" cy="17" r="2" fill="var(--surface, white)"/></>,
  up: <path d="m6 15 6-6 6 6"/>,
  info: <><circle cx="12" cy="12" r="8"/><path d="M12 11v5m0-8h.01"/></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-13 5h.01m4 0h.01m4 0h.01"/></>,
  sun: <><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M19 5l-1.4 1.4M6.4 17.6 5 19"/></>,
  moon: <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.6 8.6 0 1 0 11 11Z"/>,
  sparkle: <><path d="M12 2v4m0 12v4M2 12h4m12 0h4m-5.8-4.2L18 6m-12 12 1.8-1.8M6 6l1.8 1.8m8.4 8.4L18 18"/></>,
  download: <path d="M12 4v11m-4-4 4 4 4-4M4 16v4h16v-4"/>,
};

export function Icon({ name }) {
  return <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor"
    strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{shapes[name]}</svg>;
}

export function IconButton({ icon, label, className = '', text = false, ...props }) {
  return <button type="button" className={'icon-button ' + (text ? 'with-text ' : '') + className}
    title={label} aria-label={label} {...props}>
    <Icon name={icon} />
    {text && <span>{label}</span>}
  </button>;
}
