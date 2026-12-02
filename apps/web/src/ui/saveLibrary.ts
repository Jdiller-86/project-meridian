import {
  civilizationName, deleteSave, importSaveFile, listSaves, loadCampaign, newSlot,
  saveFile, saveGameState, type CampaignSave, type SaveInfo,
} from '../storage/saveStore.js';

export type LibraryChoice = { info: SaveInfo; game: CampaignSave };

export function openSaveLibrary(mode: 'save' | 'load', campaignId?: string, current?: CampaignSave) {
  const dialog = document.querySelector<HTMLDialogElement>('#save-library')!;
  const body = dialog.querySelector<HTMLElement>('.folio-body')!;
  const form = dialog.querySelector<HTMLFormElement>('#new-save')!;
  const input = dialog.querySelector<HTMLInputElement>('#save-name')!;
  const list = dialog.querySelector<HTMLUListElement>('#save-list')!;
  const message = dialog.querySelector<HTMLElement>('#save-message')!;
  const file = dialog.querySelector<HTMLInputElement>('#save-file')!;
  let choice: LibraryChoice | undefined;
  let saved = false;
  const saving = mode === 'save' && !!current;
  dialog.querySelector('h2')!.textContent = saving ? 'Save game' : 'Load game';
  form.hidden = !saving;
  input.value = current ? civilizationName(current.state) + ' · Turn ' + current.state.turn : '';
  input.oninput = () => input.setCustomValidity('');
  input.setCustomValidity('');
  list.replaceChildren();
  message.textContent = '';
  const close = dialog.querySelector<HTMLButtonElement>('[data-close]')!;
  close.onclick = () => dialog.close();

  // Keep the dialog open while IndexedDB commits, including on slow or full storage.
  async function run(action: () => Promise<void>, failure: string) {
    if (body.inert) return;
    body.inert = true;
    message.textContent = '';
    try { await action(); }
    catch { message.textContent = failure; }
    finally { body.inert = false; }
  }

  function button(text: string, action: () => void, className = 'hud-btn') {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = className;
    el.textContent = text;
    el.onclick = action;
    return el;
  }

  async function write(id: string, name: string, previous?: SaveInfo) {
    await saveGameState(id, current!.state, current!.history, current!.tutorial, campaignId, name, previous);
    saved = true;
    dialog.close();
  }

  async function refresh() {
    const entries = (await listSaves()).filter(s => !saving || s.campaignId !== s.id);
    list.replaceChildren();
    for (const info of entries) {
      const auto = info.id === info.campaignId;
      const row = document.createElement('li');
      row.className = 'save-row';
      row.dataset.kind = auto ? 'auto' : 'manual';
      const details = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = info.name;
      const meta = document.createElement('small');
      meta.textContent = [auto ? (info.id === campaignId ? 'Current autosave' : 'Autosave') : 'Manual',
        info.civilization, info.turn ? 'Turn ' + info.turn : 'Unreadable', auto && info.seed !== undefined ? 'Seed ' + info.seed : '',
        info.updated ? new Date(info.updated).toLocaleString(undefined, {dateStyle:'short', timeStyle:'short'}) : '']
        .filter(Boolean).join(' · ');
      details.append(name, meta);
      const actions = document.createElement('div');
      actions.className = 'save-actions';
      function confirm(label: string, perform: () => Promise<void>) {
        const yes = button(label, () => void run(perform, 'Could not update this save. Reopen the list and try again.'));
        const cancel = button('Cancel', () => { row.replaceChildren(details, actions); actions.querySelector('button')?.focus(); });
        row.replaceChildren(details, yes, cancel);
        cancel.focus();
      }
      const load = async () => {
        const game = await loadCampaign(info.id);
        if (!game) throw new Error('Save missing');
        return game;
      };
      actions.append(saving
        ? button('Replace', () => confirm('Confirm replace', () => write(info.id, info.name, info)))
        : button('Load', () => void run(async () => {
          choice = {info, game: await load()};
          dialog.close();
        }, 'Could not read this save. Choose another one.')));
      if (!saving) actions.append(button('Export', () => void run(async () => {
        const url = URL.createObjectURL(saveFile(info, await load()));
        const link = document.createElement('a');
        link.href = url;
        link.download = (info.name.replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 80) || 'campaign') + '.meridian.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }, 'Could not export this save.'), 'save-tool'));
      if (info.id !== campaignId) actions.append(button('Delete', () => confirm('Confirm delete', async () => {
        await deleteSave(info);
        await refresh();
        message.textContent = 'Save deleted.';
        close.focus();
      }), 'save-tool'));
      row.append(details, actions);
      list.append(row);
    }
    if (!entries.length) message.textContent = saving ? 'No manual saves yet.' : 'No saved games yet.';
  }

  form.onsubmit = event => {
    event.preventDefault();
    const name = input.value.trim();
    if (!name) { input.setCustomValidity('Enter a save name.'); input.reportValidity(); return; }
    void run(() => write(newSlot('save'), name), 'Save failed. Check available storage and try again.');
  };
  dialog.querySelector<HTMLButtonElement>('#save-import')!.onclick = () => file.click();
  file.onchange = () => {
    const selected = file.files?.[0];
    file.value = '';
    if (selected) void run(async () => {
      await importSaveFile(selected);
      await refresh();
      message.textContent = 'Save imported.';
    }, 'Could not import this file. Choose a Project Meridian save file.');
  };
  dialog.oncancel = e => { if (body.inert) e.preventDefault(); };
  const result = new Promise<{choice?: LibraryChoice; saved: boolean}>(resolve => {
    dialog.addEventListener('close', () => resolve({choice, saved}), {once:true});
  });
  dialog.showModal();
  void run(refresh, 'Could not read saved games. Check your local storage.').then(() => {
    if (saving) { input.focus(); input.select(); }
    else (list.querySelector('button') ?? close).focus();
  });
  return result;
}
