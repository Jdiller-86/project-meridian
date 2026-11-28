/** Shared by the HUD and by controls created inside the game dialogs. */
export function bindInterfaceFeedback() {
  const tip = document.createElement('div');
  tip.id = 'map-tooltip';
  tip.popover = 'manual';
  tip.setAttribute('role', 'tooltip');
  let anchor: HTMLElement | null = null;

  const hide = () => {
    if (tip.matches(':popover-open')) tip.hidePopover();
    if (anchor) {
      const remaining = anchor.getAttribute('aria-describedby')?.split(' ').filter(id => id !== tip.id).join(' ');
      if (remaining) anchor.setAttribute('aria-describedby', remaining);
      else anchor.removeAttribute('aria-describedby');
    }
    anchor = null;
  };
  const show = (target: EventTarget | null) => {
    const next = target instanceof Element ? target.closest<HTMLElement>('[data-tip]') : null;
    if (!next?.dataset.tip || next.matches('#header-actions:popover-open .icon-control'))
      return hide();
    if (anchor === next && tip.textContent === next.dataset.tip) return;
    hide();
    anchor = next;
    next.setAttribute('aria-describedby', [next.getAttribute('aria-describedby'),tip.id].filter(Boolean).join(' '));
    (next.closest('dialog[open], :popover-open') ?? document.body).append(tip);
    tip.textContent = next.dataset.tip;
    tip.showPopover();
    const a = next.getBoundingClientRect(),
      b = tip.getBoundingClientRect();
    tip.style.left =
      Math.max(5, Math.min(innerWidth - b.width - 5, a.left + (a.width - b.width) / 2)) + 'px';
    tip.style.top =
      (a.bottom + b.height + 7 < innerHeight ? a.bottom + 4 : Math.max(4, a.top - b.height - 4)) +
      'px';
  };
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'touch') show(e.target);
  });
  document.addEventListener('pointerout', (e) => {
    if (anchor && !anchor.contains(e.relatedTarget as Node | null)) hide();
  });
  document.addEventListener('focusin', (e) => {
    if (e.target instanceof Element && e.target.matches(':focus-visible')) show(e.target);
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
