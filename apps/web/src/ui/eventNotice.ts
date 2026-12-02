import type { EventNotice } from './majorEvents.js';
import { codexLink } from './codexLinks.js';

let openBatch: { append: (items: EventNotice[]) => void; done: Promise<void> } | undefined;

export function showNotices(notices: EventNotice[]): Promise<void> {
  if (!notices.length) return Promise.resolve();
  if (openBatch) {
    openBatch.append(notices);
    return openBatch.done;
  }

  const items = [...notices];
  let index = 0;
  const dialog = document.querySelector<HTMLDialogElement>('#event-notice')!;
  const heading = dialog.querySelector('h2')!;
  const position = dialog.querySelector('small')!;
  function showPosition() {
    position.hidden = items.length === 1;
    position.textContent = (index + 1) + ' of ' + items.length;
  }
  function render() {
    const notice = items[index]!;
    heading.textContent = notice.title;
    dialog.toggleAttribute('data-urgent', Boolean(notice.urgent));
    const kind = dialog.querySelector<HTMLElement>('#event-kind')!;
    kind.textContent = notice.reveal ?? '';
    kind.hidden = !notice.reveal;
    dialog.toggleAttribute('data-reveal', Boolean(notice.reveal));
    const body = dialog.querySelector('#event-body')!;
    body.textContent = notice.body;
    const rewards = dialog.querySelector<HTMLElement>('#event-rewards')!;
    rewards.hidden = !notice.rewards?.items.length;
    rewards.querySelector('strong')!.textContent = notice.rewards?.label ?? '';
    rewards.querySelector('ul')!.replaceChildren(...(notice.rewards?.items ?? []).map(item => {
      const entry = document.createElement('li');
      const image = document.createElement('img');
      image.alt = '';
      image.src = item.image;
      const link = codexLink(item.key, item.name);
      link.prepend(image);
      entry.append(link);
      return entry;
    }));
    showPosition();
    dialog.querySelector('.event-art')!.replaceChildren(...notice.pictures.map(picture => {
      const figure = document.createElement('figure');
      const image = document.createElement('img');
      image.src = picture.src;
      image.alt = '';
      if (picture.key) {
        const link = codexLink(picture.key);
        link.setAttribute('aria-label', link.dataset.tip!);
        link.replaceChildren(image);
        figure.append(link);
      } else figure.append(image);
      if (picture.caption) {
        const caption = document.createElement('figcaption');
        caption.textContent = picture.caption;
        figure.append(caption);
      }
      return figure;
    }));
    dialog.querySelector('.event-pages')!.scrollTop = 0;
    heading.focus({ preventScroll: true });
  }
  const done = new Promise<void>(resolve => {
    function acknowledge(event: Event) {
      event.preventDefault();
      if (++index < items.length) {
        render();
        return;
      }
      openBatch = undefined;
      dialog.close();
      resolve();
    }
    dialog.querySelector('form')!.onsubmit = acknowledge;
    dialog.oncancel = acknowledge;
  });
  openBatch = { done, append(more) { items.push(...more); showPosition(); } };
  render();
  dialog.showModal();
  heading.focus();
  return done;
}
