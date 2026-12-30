import { useLayoutEffect } from 'react';

export function useMenu(open, anchor, panel, close, width = 0) {
  useLayoutEffect(() => {
    if (!open) return;
    const button = anchor.current;
    const menu = panel.current;
    menu.showPopover();
    function position() {
      const box = button.getBoundingClientRect();
      const margin = 12;
      const below = innerHeight - box.bottom - margin;
      const above = box.top - margin;
      const up = below < 260 && above > below;
      const size = Math.min(innerWidth - margin * 2, Math.max(box.width, width));
      menu.style.width = size + 'px';
      menu.style.left = Math.max(margin, Math.min(box.left, innerWidth - size - margin)) + 'px';
      menu.style.top = up ? 'auto' : box.bottom + 5 + 'px';
      menu.style.bottom = up ? innerHeight - box.top + 5 + 'px' : 'auto';
      menu.style.maxHeight = Math.max(40, (up ? above : below) - 5) + 'px';
    }
    function outside(event) {
      const path = event.composedPath();
      if (!path.includes(button) && !path.includes(menu)) close();
    }
    position();
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      if (menu.matches(':popover-open')) menu.hidePopover();
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [open, width]);
}
