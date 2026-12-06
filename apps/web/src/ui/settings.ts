import type { SoundManager } from '../audio/SoundManager.js';
import { prefersCanvasMap, setCanvasMapPreference } from '../renderer/mapRendererPreference.js';
import type { IsoMapView } from '../renderer/IsoMapView.js';
import { hostedReports, reportsEnabled, setReportsEnabled, sendPendingReports } from '../storage/campaignReport.js';

export function bindSettings(sound: SoundManager) {
  const dialog = document.querySelector<HTMLDialogElement>('#settings')!;
  const compatibility = dialog.querySelector<HTMLInputElement>('#settings-canvas')!;
  const switchRenderer = dialog.querySelector<HTMLButtonElement>('#settings-switch-renderer')!;
  const status = dialog.querySelector<HTMLElement>('#renderer-status')!;
  compatibility.checked = prefersCanvasMap();
  let activePreference = compatibility.checked;
  let restart: (() => Promise<void>) | undefined;
  compatibility.onchange = () => {
    setCanvasMapPreference(compatibility.checked);
    const pending = Boolean(map) && compatibility.checked !== activePreference;
    switchRenderer.hidden = !pending || !restart;
    status.textContent = pending && !restart ? 'Applies the next time you open a map.' : '';
  };
  switchRenderer.onclick = async () => {
    switchRenderer.disabled = true;
    try { await restart?.(); }
    catch (error) { status.textContent = error instanceof Error ? error.message : 'Could not switch renderer.'; }
    finally { switchRenderer.disabled = false; }
  };
  const reports = dialog.querySelector<HTMLInputElement>('#settings-reports')!;
  reports.closest('fieldset')!.hidden = !hostedReports;
  reports.checked = reportsEnabled();
  reports.onchange = () => setReportsEnabled(reports.checked);
  if (hostedReports) {
    window.addEventListener('online', sendPendingReports);
    void sendPendingReports();
  }
  const music = dialog.querySelector<HTMLInputElement>('#music-volume')!;
  const effects = dialog.querySelector<HTMLInputElement>('#effects-volume')!;
  const ambient = dialog.querySelector<HTMLInputElement>('#settings-effects')!;
  const fastTurns = dialog.querySelector<HTMLInputElement>('#settings-fast-turns')!;
  const fastTurnsNote = dialog.querySelector<HTMLElement>('#fast-turns-note')!;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let fastTurnsPreferred = false;
  const grid = dialog.querySelector<HTMLInputElement>('#settings-grid')!;
  const gridButton = document.getElementById('btn-grid')!;
  const yields = dialog.querySelector<HTMLInputElement>('#settings-yields')!;
  const yieldButton = document.getElementById('btn-yields')!;
  const resources = dialog.querySelector<HTMLInputElement>('#settings-resources')!;
  const resourceButton = document.getElementById('btn-resources')!;
  const effectsButton = document.getElementById('btn-effects')!;
  const sites = dialog.querySelector<HTMLInputElement>('#settings-sites')!;
  let map: IsoMapView | undefined;
  try {
    const saved = JSON.parse(localStorage.getItem('meridian-settings') ?? '{}');
    if (Number.isFinite(saved.music)) music.value = String(saved.music);
    if (Number.isFinite(saved.effects)) effects.value = String(saved.effects);
    if (typeof saved.ambient === 'boolean') ambient.checked = saved.ambient;
    if (typeof saved.fastTurns === 'boolean') fastTurnsPreferred = saved.fastTurns;
    if (typeof saved.grid === 'boolean') grid.checked = saved.grid;
    if (typeof saved.yields === 'boolean') yields.checked = saved.yields;
    if (typeof saved.resources === 'boolean') resources.checked = saved.resources;
    if (typeof saved.sites === 'boolean') sites.checked = saved.sites;
  } catch { /* Use the defaults when storage is unavailable. */ }
  function applyPlayback() {
    fastTurns.checked = fastTurnsPreferred || reducedMotion.matches;
    fastTurns.disabled = reducedMotion.matches;
    fastTurnsNote.hidden = !reducedMotion.matches;
  }
  reducedMotion.addEventListener('change', applyPlayback);
  applyPlayback();
  function applyAudio() {
    for (const input of [music, effects]) {
      const value = input.value + '%';
      dialog.querySelector<HTMLOutputElement>('output[for="' + input.id + '"]')!.value = value;
      input.setAttribute('aria-valuetext', value);
    }
    sound.setVolumes(music.valueAsNumber, effects.valueAsNumber);
  }
  function applyMap() {
    gridButton.setAttribute('aria-pressed', String(grid.checked));
    yieldButton.setAttribute('aria-pressed', String(yields.checked));
    resourceButton.setAttribute('aria-pressed', String(resources.checked));
    effectsButton.setAttribute('aria-pressed', String(ambient.checked));
    map?.setGrid(grid.checked);
    map?.setYields(yields.checked);
    map?.setResourceIcons(resources.checked);
    map?.setEffects(ambient.checked);
    map?.setSiteSuggestions(sites.checked);
  }
  function save() {
    try {
      localStorage.setItem('meridian-settings', JSON.stringify({
        music: music.valueAsNumber, effects: effects.valueAsNumber, ambient: ambient.checked, fastTurns: fastTurnsPreferred,
        grid: grid.checked, yields: yields.checked, resources: resources.checked, sites: sites.checked,
      }));
    } catch { /* Preferences still apply for this session. */ }
  }
  dialog.oninput = event => {
    if (event.target === music || event.target === effects) applyAudio();
    else if (event.target === fastTurns) fastTurnsPreferred = fastTurns.checked;
    else applyMap();
    save();
  };
  gridButton.onclick = () => { grid.checked = !grid.checked; applyMap(); save(); };
  yieldButton.onclick = () => { yields.checked = !yields.checked; applyMap(); save(); };
  resourceButton.onclick = () => { resources.checked = !resources.checked; applyMap(); save(); };
  effectsButton.onclick = () => { ambient.checked = !ambient.checked; applyMap(); save(); };
  document.getElementById('start-settings')!.onclick = document.getElementById('btn-settings')!.onclick = () => dialog.showModal();
  applyAudio();
  applyMap();
  return {
    fastRivalTurns: () => fastTurns.checked,
    attachMap(view: IsoMapView, restartMap?: () => Promise<void>) {
      map = view;
      restart = restartMap;
      activePreference = compatibility.checked;
      applyMap();
    },
  };
}
