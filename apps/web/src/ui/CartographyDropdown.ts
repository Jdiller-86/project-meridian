export type Choice = readonly [value: string, label: string, portrait?: string];

let nextId = 0;

export class CartographyDropdown extends HTMLElement {
  readonly trigger = document.createElement('button');
  private readonly list = document.createElement('div');
  private choices: readonly Choice[] = [];
  private selected = 0;
  private active = 0;
  private searchPrefix = '';
  private lastKey = 0;
  private listeners?: AbortController;

  constructor() {
    super();
    this.list.id = 'cartography-list-' + ++nextId;
    this.list.className = 'cartography-list';
    this.list.popover = 'auto';
    this.list.setAttribute('role', 'listbox');
    this.trigger.type = 'button';
    this.trigger.className = 'hud-btn cartography-trigger';
    this.trigger.setAttribute('role', 'combobox');
    this.trigger.setAttribute('aria-controls', this.list.id);
    this.trigger.setAttribute('aria-expanded', 'false');
    this.trigger.popoverTargetElement = this.list;
    this.trigger.onkeydown = (event) => this.navigate(event);
    this.list.onmousedown = (event) => event.preventDefault();
    this.list.onclick = (event) => {
      const option = (event.target as Element).closest<HTMLElement>('[role=option]');
      if (option) this.choose(Number(option.dataset.index));
    };
    this.list.addEventListener('beforetoggle', (event) => {
      const opening = (event as ToggleEvent).newState === 'open';
      this.trigger.setAttribute('aria-expanded', String(opening));
      if (opening) {
        this.active = this.selected;
        requestAnimationFrame(() => {
          if (!this.open) return;
          this.place();
          this.highlight(this.active);
        });
        this.listeners?.abort();
        this.listeners = new AbortController();
        const { signal } = this.listeners;
        window.addEventListener('resize', this.place, { signal });
        window.addEventListener('scroll', this.place, { capture: true, signal });
      } else {
        this.trigger.removeAttribute('aria-activedescendant');
        this.listeners?.abort();
      }
    });
  }

  configure(label: string, choices: readonly Choice[], initial = choices[0]?.[0]) {
    this.choices = choices;
    this.replaceChildren(this.trigger, this.list);
    this.trigger.setAttribute('aria-label', label);
    this.list.setAttribute('aria-label', label);
    this.trigger.disabled = !choices.length;
    this.list.replaceChildren(
      ...choices.map(([, text, portrait], i) => {
        const option = document.createElement('div');
        option.setAttribute('role', 'option');
        option.id = this.list.id + '-' + i;
        option.dataset.index = String(i);
        option.textContent = text;
        if (portrait) {
          const image = document.createElement('img');
          image.className = 'choice-portrait';
          image.src = portrait;
          image.alt = '';
          option.prepend(image);
        }
        return option;
      }),
    );
    this.value = initial ?? '';
    return this;
  }

  get value() {
    return this.choices[this.selected]?.[0] ?? '';
  }
  set value(value: string) {
    this.selected = Math.max(
      0,
      this.choices.findIndex(([id]) => id === value),
    );
    const option = this.list.children[this.selected];
    this.trigger.replaceChildren(...Array.from(option?.childNodes ?? [], node => node.cloneNode(true)));
    Array.from(this.list.children).forEach((row, i) =>
      row.setAttribute('aria-selected', String(i === this.selected)),
    );
  }

  disconnectedCallback() {
    this.listeners?.abort();
  }
  private get open() {
    return this.list.matches(':popover-open');
  }

  private place = () => {
    const rect = this.trigger.getBoundingClientRect();
    const listScrollH = this.list.scrollHeight;
    const below = window.innerHeight - rect.bottom - 6;
    const above = rect.top - 6;
    const up = below < Math.min(260, listScrollH) && above > below;
    const minW = Math.min(rect.width, window.innerWidth - 12);
    const maxH = Math.max(0, Math.min(280, up ? above : below));
    const listW = Math.max(minW, this.list.offsetWidth);
    const listH = Math.min(maxH, this.list.offsetHeight || listScrollH);
    const style = this.list.style;
    style.minWidth = minW + 'px';
    style.maxHeight = maxH + 'px';
    style.left = Math.max(6, Math.min(rect.left, window.innerWidth - listW - 6)) + 'px';
    style.top = (up ? rect.top - listH : rect.bottom) + 'px';
  };

  private highlight(index: number) {
    this.list.querySelector('.active')?.classList.remove('active');
    this.active = index;
    const row = this.list.children[index]!;
    row.classList.add('active');
    this.trigger.setAttribute('aria-activedescendant', row.id);
    row.scrollIntoView({ block: 'nearest' });
  }

  private choose(index: number) {
    const changed = index !== this.selected;
    this.value = this.choices[index]![0];
    this.list.hidePopover();
    this.trigger.focus();
    if (changed) this.dispatchEvent(new Event('change', { bubbles: true }));
  }

  private navigate(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Tab') {
      if (this.open) this.list.hidePopover();
      return;
    }
    if (e.key === 'Escape' && !this.open) return;
    if (
      !['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape', 'Enter', ' '].includes(e.key) &&
      e.key.length !== 1
    )
      return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') return this.list.hidePopover();
    const wasOpen = this.open;
    if (!wasOpen) this.list.showPopover();
    const last = this.choices.length - 1;
    switch (e.key) {
      case 'Enter':
      case ' ':
        if (wasOpen) this.choose(this.active);
        break;
      case 'ArrowDown':
        this.highlight(Math.min(last, this.active + 1));
        break;
      case 'ArrowUp':
        this.highlight(Math.max(0, this.active - 1));
        break;
      case 'Home':
        this.highlight(0);
        break;
      case 'End':
        this.highlight(last);
        break;
      default: {
        const now = performance.now();
        this.searchPrefix =
          (now - this.lastKey < 600 ? this.searchPrefix : '') + e.key.toLocaleLowerCase();
        this.lastKey = now;
        const match = this.choices.findIndex(([, text]) =>
          text.toLocaleLowerCase().startsWith(this.searchPrefix),
        );
        if (match >= 0) this.highlight(match);
      }
    }
  }
}

customElements.define('cartography-dropdown', CartographyDropdown);
