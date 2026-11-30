import { CIV_LIST } from '@meridian/content';
import { art, articleKey, entries } from './codexEntries.js';

const terms = new Map<string, string>();
const researchTerms = new Map<string, string>();
const normalize = (name: string) => name.toLowerCase().replaceAll('’', "'");
function term(name: string, key: string) {
  terms.set(normalize(name), key);
}

for (const entry of entries.values()) {
  const name = normalize(entry.name);
  if (entry.key.startsWith('techs/')) researchTerms.set(name, entry.key);
  // Units, buildings and governments precede their namesake research articles.
  if (!terms.has(name)) term(entry.name, entry.key);
  if (entry.category === 'units' || entry.key.startsWith('buildings/')) {
    for (const name of entry.name.split(' / ')) {
      term(name, entry.key);
      if (name.endsWith('man')) term(name.slice(0, -3) + 'men', entry.key);
      else if (/[^aeiou]y$/i.test(name)) term(name.slice(0, -1) + 'ies', entry.key);
      else if (!name.endsWith('s')) term(name + 's', entry.key);
    }
  }
}
for (const civ of CIV_LIST) {
  term(civ.leader, 'civs/' + civ.id);
  term(civ.alwaysOnTrait.name, 'civs/' + civ.id);
}
for (const [guide, names] of Object.entries({
  groups: ['army', 'armies', 'form army', 'rally units', 'swap places'],
  combat: ['combat', 'city militia', 'veteran rank', 'siege', 'unit upgrades'],
  healing: ['fortification', 'fortify', 'healing', 'rest'],
  borders: ['loyalty', 'loyalty flip', 'loyalty flips', 'cultural borders', 'great person', 'great people', 'cultural milestone', 'cultural milestones', 'culture'],
  roads: ['road', 'roads', 'railroad', 'railroads', 'railway', 'strategic resource', 'strategic resources', 'luxury'],
  diplomacy: ['diplomacy', 'trade agreement', 'trade agreements', 'espionage', 'war weariness', 'warmonger', 'peace treaty', 'denunciation', 'delegation', 'friendship', 'alliance'],
  production: ['rush buy', 'rush-buy', 'rush-buying', 'production queue', 'obsolete units'],
  victory: ['victory', 'domination', 'spaceflight', 'economic victory', 'cultural victory', 'city programs'],
  research: ['research', 'research insight', 'insight', 'insights', 'government', 'governments'],
  growth: ['population growth', 'happiness', 'happiness cap', 'tile improvement', 'tile improvements'],
  transport: ['embark', 'disembark', 'transport'],
  treasury: ['treasury', 'maintenance', 'upkeep'],
})) for (const name of names) term(name, 'mechanics/' + guide);

const pattern = new RegExp('(?<![\\p{L}\\p{N}_])(?:' + [...terms.keys()]
  .sort((a, b) => b.length - a.length)
  .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll("'", "['’]"))
  .join('|') + ')(?![\\p{L}\\p{N}_])', 'giu');

export function* codexMentions(text: string) {
  for (const match of text.matchAll(pattern)) {
    const name = normalize(match[0]);
    let key = terms.get(name)!;
    // Saved chronicles store prose. "University discovered" is the technology,
    // while the University listed among its rewards is the building.
    const research = researchTerms.get(name);
    if (research && research !== key) {
      const before = text.slice(0, match.index);
      const after = text.slice(match.index! + match[0].length);
      if (/\b(?:research(?:ing|ed)?\s+|leads to\s+[^.!?]*)$/i.test(before) ||
        /^\s+(?:discovered|established|researched|research|insight)\b/i.test(after)) key = research;
    }
    yield { key, label: match[0], index: match.index! };
  }
}

export function codexLink(key: string, label = entries.get(key)!.name) {
  const link = document.createElement('a');
  link.className = 'codex-ref';
  link.href = '#codex/' + key.split('/').map(encodeURIComponent).join('/');
  link.dataset.codex = key;
  link.setAttribute('aria-haspopup', 'dialog');
  const {description} = entries.get(key)!;
  link.dataset.tip = description.length <= 180 ? description : description.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? description;
  link.textContent = label;
  return link;
}

export function codexBook(key: string) {
  const link = codexLink(key);
  const icon = document.createElement('img');
  icon.src = art('codex', 'codex_button');
  const name = entries.get(key)!.name;
  icon.alt = 'Open ' + name + ' in the Codex';
  link.dataset.tip = name + ' · ' + link.dataset.tip;
  link.classList.add('codex-book');
  link.replaceChildren(icon);
  return link;
}

// Action controls keep their primary behavior. Render their article references
// alongside the action (e.g. a research card) or in the selected item's detail.
const skip = 'a,button,input,textarea,select,summary,script,style,svg,canvas,[contenteditable],cartography-dropdown,[role=tooltip],#surprise-war,#tile-readout,#interface-tour,.codex-sidebar,#codex-modal article header,.save-row strong,.dip-good,#city-name,.outcome-hero,#report-nav,#result-nations,#record-legend,#record-table,#nation-table';

function annotate(node: Text) {
  const parent = node.parentElement;
  if (!parent || !/\p{L}/u.test(node.data) || parent.closest(skip)) return;
  const self = parent.closest<HTMLElement>('article[data-entry]')?.dataset.entry;
  const text = node.data;
  let end = 0;
  const fragment = document.createDocumentFragment();
  for (const { key, label, index } of codexMentions(text)) {
    if (key === self) continue;
    fragment.append(text.slice(end, index), codexLink(key, label));
    end = index + label.length;
  }
  if (end) {
    fragment.append(text.slice(end));
    node.replaceWith(fragment);
  }
}

export function bindCodexLinks(open: (key: string) => void) {
  function scan(node: Node) {
    if (!node.isConnected) return;
    if (node instanceof Text) return annotate(node);
    if (!(node instanceof HTMLElement) || node.closest(skip)) return;
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    nodes.forEach(annotate);
  }
  scan(document.body);
  new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'characterData') scan(record.target);
      else record.addedNodes.forEach(scan);
    }
  }).observe(document.body, { childList: true, characterData: true, subtree: true });
  document.addEventListener('click', event => {
    const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[data-codex]');
    if (!link || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    link.focus({ preventScroll: true });
    open(link.dataset.codex!);
  });
  function readAddress() {
    if (!location.hash.startsWith('#codex/')) return;
    let key: string;
    try { key = articleKey(decodeURIComponent(location.hash.slice(7))); } catch { return; }
    if (entries.has(key)) open(key);
  }
  window.addEventListener('hashchange', readAddress);
  readAddress();
}
