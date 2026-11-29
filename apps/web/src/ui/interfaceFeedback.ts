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
  document.addEventListener('pointerdown', hide);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hide();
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
