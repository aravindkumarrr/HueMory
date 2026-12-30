import { useEffect, useRef, useState } from 'react';

function locationPath() {
  return window.location.hash.startsWith('#/') ? window.location.hash.slice(1) : '/';
}

function routeFor(path) {
  const [pathname, query] = path.split('?');
  const [, section, id, action] = pathname.split('/');
  return { path, section: section || 'welcome', id, action, params: new URLSearchParams(query) };
}

const discard = () => window.confirm('Leave the editor? Your draft stays on this device.');

export function useRoutes(dirty) {
  const [route, setRoute] = useState(() => routeFor(locationPath()));
  const current = useRef(null);
  if (current.current === null) {
    current.current = { ...window.history.state, path: locationPath(), position: window.history.state?.position ?? 0 };
  }

  useEffect(() => {
    window.history.replaceState(current.current, '');
    function arrive(event) {
      const next = locationPath();
      if (next === current.current.path) {
        if (Number.isInteger(event.state?.position)) current.current = { ...event.state, path: next };
        return;
      }
      if (dirty.current && !discard()) {
        const offset = current.current.position - event.state?.position;
        if (Number.isInteger(offset) && offset !== 0) window.history.go(offset);
        else window.history.replaceState(current.current, '', '#' + current.current.path);
        return;
      }
      dirty.current = false;
      current.current = { position: current.current.position + 1, ...event.state, path: next };
      window.history.replaceState(current.current, '');
      setRoute(routeFor(next));
    }
    function warn(event) {
      if (dirty.current) {
        event.preventDefault();
        event.returnValue = '';
      }
    }
    window.addEventListener('popstate', arrive);
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('popstate', arrive);
      window.removeEventListener('beforeunload', warn);
    };
  }, [dirty]);

  function go(path, { replace = false, force = false } = {}) {
    if (current.current.path === path) return true;
    if (dirty.current && !force && !discard()) return false;
    dirty.current = false;
    const previous = current.current;
    current.current = {
      path,
      position: previous.position + (replace ? 0 : 1),
      from: replace ? previous.from : previous.path,
    };
    window.history[replace ? 'replaceState' : 'pushState'](current.current, '', '#' + path);
    setRoute(routeFor(path));
    return true;
  }

  function back(fallback) {
    if (current.current.from && current.current.position > 0) window.history.back();
    else go(fallback, { replace: true });
  }

  return { route, go, back, from: current.current.from };
}
