/** Shared by the HUD and by controls created inside the game dialogs. */
export function bindInterfaceFeedback() {
  const tip = document.createElement('div');
  tip.id = 'map-tooltip';
  tip.popover = 'manual';
  tip.setAttribute('role', 'tooltip');
  let anchor: HTMLElement | null = null;
  let pending: HTMLElement | null = null;
  let timer = 0;

  const cancelPending = () => {
    clearTimeout(timer);
    pending = null;
  };

  const hide = () => {
    cancelPending();
    visibility.disconnect();
    content.disconnect();
    if (tip.matches(':popover-open')) tip.hidePopover();
    if (anchor) {
      const remaining = anchor.getAttribute('aria-describedby')?.split(' ').filter(id => id !== tip.id).join(' ');
      if (remaining) anchor.setAttribute('aria-describedby', remaining);
      else anchor.removeAttribute('aria-describedby');
    }
    anchor = null;
  };
  function targetOf(target: EventTarget | null) {
    const next = target instanceof Element ? target.closest<HTMLElement>('[data-tip]') : null;
    return next?.dataset.tip && !next.matches('#header-actions:popover-open .icon-control') ? next : null;
  }
  function position(next: HTMLElement) {
    const a = next.getBoundingClientRect(),
      b = tip.getBoundingClientRect();
    tip.style.left =
      Math.max(5, Math.min(innerWidth - b.width - 5, a.left + (a.width - b.width) / 2)) + 'px';
    tip.style.top =
      (a.bottom + b.height + 7 < innerHeight ? a.bottom + 4 : Math.max(4, a.top - b.height - 4)) +
      'px';
  }
  function refresh() {
    if (!anchor?.isConnected || !anchor.getClientRects().length || !anchor.dataset.tip) return hide();
    if (tip.textContent !== anchor.dataset.tip) tip.textContent = anchor.dataset.tip;
    position(anchor);
  }
  const visibility = new ResizeObserver(refresh);
  const content = new MutationObserver(refresh);
  function show(next: HTMLElement | null) {
    cancelPending();
    if (next && anchor === next) return refresh();
    hide();
    if (!next?.isConnected || !next.getClientRects().length || !next.dataset.tip) return;
    anchor = next;
    (next.closest('dialog[open], :popover-open') ?? document.body).append(tip);
    tip.textContent = next.dataset.tip;
    next.setAttribute('aria-describedby', [next.getAttribute('aria-describedby'),tip.id].filter(Boolean).join(' '));
    tip.showPopover();
    position(next);
    visibility.observe(next);
    content.observe(next,{attributes:true,attributeFilter:['data-tip']});
  }
  let touchTimer = 0;
  let suppressClick = false;
  const clearTouch = () => { clearTimeout(touchTimer); touchTimer = 0; };

  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const next = targetOf(e.target);
    if (next && (anchor === next || pending === next)) return;
    hide();
    if (next) {
      pending = next;
      timer = window.setTimeout(() => show(next), 350);
    }
  });
  document.addEventListener('pointerout', (e) => {
    const current = pending ?? anchor;
    if (current && !current.contains(e.relatedTarget as Node | null)) hide();
  });
  document.addEventListener('focusin', (e) => {
    if (e.target instanceof Element && e.target.matches(':focus-visible')) show(targetOf(e.target));
  });
  document.addEventListener('focusout', hide);
  document.addEventListener('pointerdown', (e) => {
    clearTouch();
    if (e.pointerType === 'touch') {
      const next = targetOf(e.target);
      if (next && next !== anchor) {
        touchTimer = window.setTimeout(() => {
          suppressClick = true;
          show(next);
        }, 450);
      } else {
        hide();
      }
      return;
    }
    hide();
  });
  document.addEventListener('pointerup', clearTouch);
  document.addEventListener('pointercancel', clearTouch);
  document.addEventListener('click', (e) => {
    if (suppressClick) {
      suppressClick = false;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    // Unify backdrop click dismissal across all non-blocking folio dialogs.
    if (
      e.target instanceof HTMLDialogElement &&
      e.target.open &&
      e.target.classList.contains('folio') &&
      !e.target.matches('#endgame, #guide-invitation, #interface-tour') &&
      !e.target.querySelector('[inert]')
    ) {
      e.target.close();
    }
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hide();
    // Unify ArrowLeft/ArrowRight/Home/End navigation across aria-pressed modal tab bars.
    if (
      (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') &&
      e.target instanceof HTMLButtonElement &&
      e.target.hasAttribute('aria-pressed')
    ) {
      const nav = e.target.closest('nav[aria-label]');
      if (!nav) return;
      const tabs = Array.from(nav.querySelectorAll<HTMLButtonElement>('button[aria-pressed]:not([hidden]):not(:disabled)'));
      const index = tabs.indexOf(e.target);
      if (index < 0 || tabs.length < 2) return;
      e.preventDefault();
      const nextIndex =
        e.key === 'Home' ? 0 :
        e.key === 'End' ? tabs.length - 1 :
        (index + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      const nextTab = tabs[nextIndex]!;
      nextTab.focus();
      nextTab.click();
    }
  });
  document.addEventListener('scroll', hide, true);
  document.addEventListener(
    'beforetoggle',
    (e) => {
      if (e.target !== tip) hide();
    },
    true,
  );
  window.addEventListener('resize', hide);

  // Keep native constraints and blocked submissions. Present errors beside the field.
  document.addEventListener(
    'invalid',
    (e) => {
      const input = e.target;
      if (!(input instanceof HTMLInputElement) || !input.id) return;
      e.preventDefault();
      const id = input.id + '-error';
      let error = document.getElementById(id);
      if (!error) {
        error = document.createElement('p');
        error.id = id;
        error.className = 'field-error';
        error.setAttribute('role', 'alert');
        (input.closest('label') ?? input).after(error);
      }
      error.textContent = input.validationMessage;
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-errormessage', id);
      input.focus();
    },
    true,
  );
  document.addEventListener('input', (e) => {
    const input = e.target;
    if (!(input instanceof HTMLInputElement) || !input.hasAttribute('aria-errormessage')) return;
    const error = document.getElementById(input.getAttribute('aria-errormessage')!);
    if (!input.validity.valid) {
      if (error) error.textContent = input.validationMessage;
      return;
    }
    error?.remove();
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-errormessage');
  });
}
