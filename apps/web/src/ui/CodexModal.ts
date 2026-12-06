import { art, categories, entries, type Category } from './codexEntries.js';
import { bindCodexLinks, codexLink } from './codexLinks.js';

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

export class CodexModal {
  private readonly dialog = document.querySelector<HTMLDialogElement>('#codex-modal')!;
  private readonly search = this.dialog.querySelector('input')!;
  private readonly tabs = this.dialog.querySelector<HTMLElement>('.codex-tabs')!;
  private readonly list = this.dialog.querySelector<HTMLElement>('.codex-index')!;
  private readonly article = this.dialog.querySelector<HTMLElement>('article')!;
  private readonly browse = this.dialog.querySelector<HTMLButtonElement>('#codex-browse')!;
  private readonly compact = matchMedia('(max-width: 650px)');
  private category: Category = 'mechanics';
  private key = 'mechanics/turns';

  constructor() {
    for (const [id, name] of Object.entries(categories)) {
      const button = element('button');
      const icon = element('img');
      icon.src = art('codex', id === 'mechanics' ? 'codex_button' : 'cat_' + id);
      icon.alt = '';
      button.append(
        icon,
        element(
          'span',
          id === 'techs' ? 'Techs' : id === 'terrain' ? 'Terrain' : id === 'civs' ? 'Civs' : name,
        ),
      );
      if (button.textContent !== name) button.setAttribute('aria-label', button.textContent + ' · ' + name);
      button.dataset.tip = name;
      button.dataset.category = id;
      button.onclick = () => {
        this.category = id as Category;
        this.search.value = '';
        this.refresh();
      };
      this.tabs.append(button);
    }
    this.browse.onclick = () => {
      const opening = this.browse.getAttribute('aria-expanded') === 'false';
      this.setBrowsing(opening);
      if (opening) this.list.querySelector('[aria-current="true"]')?.scrollIntoView({block:'nearest'});
      else this.article.focus();
    };
    document.getElementById('codex-clear')!.onclick = () => {
      this.search.value = '';
      this.refresh();
      this.search.focus();
    };
    this.search.oninput = () => {
      this.setBrowsing(true);
      this.key = '';
      this.refresh();
    };
    this.dialog.querySelector<HTMLButtonElement>('[data-close]')!.onclick = () =>
      this.dialog.close();
    this.dialog.addEventListener('click', (e) => {
      if (e.target === this.dialog) this.dialog.close();
    });
    document.querySelector<HTMLButtonElement>('#btn-codex')!.onclick = () => this.open();
    window.addEventListener('keydown', (e) => {
      if (
        e.key !== 'F1' &&
        (e.key !== '?' ||
          (e.target instanceof HTMLElement && e.target.closest('input,textarea,[contenteditable]')))
      )
        return;
      e.preventDefault();
      if (!document.querySelector('#event-notice[open]')) this.open();
    });
    bindCodexLinks(key => this.open(key));
  }

  private setBrowsing(open: boolean) {
    this.browse.setAttribute('aria-expanded', String(open));
    this.browse.textContent = open ? 'Read entry' : 'Browse index';
  }

  open(key?: string): void {
    if (key) {
      this.key = key;
      this.category = entries.get(key)!.category;
      this.search.value = '';
    }
    if (!this.dialog.open) {
      const origin = document.activeElement;
      const popover = origin?.closest<HTMLElement>('[popover]:popover-open');
      this.dialog.showModal();
      if (popover && origin instanceof HTMLElement) this.dialog.addEventListener('close', () => {
        if (!origin.isConnected || popover.closest('dialog:not([open])')) return;
        popover.showPopover();
        origin.focus({ preventScroll: true });
      }, { once: true });
    }
    this.setBrowsing(!key && Boolean(this.search.value.trim()));
    this.refresh();
    if (!key && (!this.compact.matches || this.search.value.trim())) this.search.focus();
    else this.article.focus({ preventScroll: true });
  }

  private refresh(): void {
    document.getElementById('codex-clear')!.hidden = !this.search.value;
    const query = this.search.value.trim().toLowerCase();
    const terms = query.split(/\s+/);
    const items = [...entries.values()].filter((entry) => {
      if (!query) return entry.category === this.category;
      const text = [entry.name, entry.kind, entry.description, ...(entry.sections?.flat() ?? [])];
      const searchable = text.join(' ').toLowerCase();
      return terms.every((word) => searchable.includes(word));
    });
    if (query || this.category !== 'mechanics')
      items.sort((a, b) => {
        // An exact title first, then titles that start with the query, then any title that contains it.
        const rank = (name: string) => { const n = name.toLowerCase(); return n === query ? 3 : n.startsWith(query) ? 2 : n.includes(query) ? 1 : 0; };
        const byTitleMatch = rank(b.name) - rank(a.name);
        return byTitleMatch || a.name.localeCompare(b.name);
      });
    if (!items.some((e) => e.key === this.key)) this.key = items[0]?.key ?? '';
    this.tabs
      .querySelectorAll('button')
      .forEach((b) =>
        b.setAttribute('aria-pressed', String(!query && b.dataset.category === this.category)),
      );
    this.list.replaceChildren();
    for (const entry of items) {
      const b = element('button', entry.name);
      if (query || entry.category !== 'mechanics') b.append(element('small', entry.kind));
      b.dataset.entry = entry.key;
      b.setAttribute('aria-current', String(entry.key === this.key));
      b.onclick = () => {
        this.key = entry.key;
        this.list.querySelector('[aria-current="true"]')?.setAttribute('aria-current', 'false');
        b.setAttribute('aria-current', 'true');
        this.renderArticle();
        if (this.compact.matches) {
          this.setBrowsing(false);
          this.article.focus();
        }
      };
      this.list.append(b);
    }
    this.browse.disabled = !items.length;
    if (!items.length) this.list.append(element('p', 'No matching entries.'));
    else
      this.list
        .querySelector('[aria-current="true"]')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    this.renderArticle();
  }

  private renderArticle(): void {
    this.article.replaceChildren();
    this.article.scrollTop = 0;
    const entry = entries.get(this.key);
    if (!entry) return;
    this.article.dataset.category = entry.category;
    this.article.dataset.entry = entry.key;
    const hero = element('header'),
      portrait = element('img'),
      title = element('div');
    portrait.src = entry.image;
    portrait.alt = '';
    title.append(element('h3', entry.name), element('p', entry.kind));
    hero.append(portrait, title);
    this.article.append(hero);
    if (entry.description) this.article.append(element('p', entry.description));
    for (const [heading, body] of entry.sections ?? []) {
      const section = element('section');
      section.append(element('h4', heading), element('p', body));
      this.article.append(section);
    }
    const dl = element('dl');
    for (const [label, value] of entry.facts) dl.append(element('dt', label), element('dd', value));
    if (dl.childElementCount) this.article.append(dl);
    for (const { label, keys } of entry.links) {
      if (!keys.length) continue;
      const section = element('section');
      section.append(element('h4', label));
      for (const k of keys) {
        const link = codexLink(k);
        link.classList.add('index-link');
        section.append(link);
      }
      this.article.append(section);
    }
  }
}
