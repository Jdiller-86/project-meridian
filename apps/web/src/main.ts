import './ui/CartographyDropdown.js';
import { bindSettings } from './ui/settings.js';
import { NewGameModal } from './ui/NewGameModal.js';
import { CodexModal } from './ui/CodexModal.js';
import { chooseCampaign } from './ui/startMenu.js';
import './style.css';
import './ui/startMenu.css';
import './ui/folioControls.css';
import { bindInterfaceFeedback } from './ui/interfaceFeedback.js';
import { SoundManager } from './audio/SoundManager.js';
import { resumeKey, UpdateDispatch } from './ui/updateDispatch.js';

const updates = new UpdateDispatch();

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app');
  if (!container) throw new Error('Missing #app container');

  bindInterfaceFeedback();
  const music = document.querySelector<HTMLAudioElement>('#soundtrack')!;
  const sound = new SoundManager(music);
  document.addEventListener('close', (event) => {
    if (event.target instanceof Element && event.target.matches('dialog'))
      sound.paper('close');
  }, true);
  document.addEventListener('toggle', (event) => {
    const menu = event.target;
    if (!(menu instanceof HTMLElement)) return;
    if (event.newState === 'open' && menu.matches('#tech-modal, #codex-modal, #advisor-council, #victory-screen'))
      sound.paper('open');
    if (event.newState === 'closed' && !menu.closest('dialog:not([open])') &&
        menu.matches('#header-actions, #stack-roster, .cartography-list, .minimap-frame'))
      sound.paper('close');
  }, true);
  const titleSound = document.getElementById('start-sound')!;
  const mute = document.getElementById('btn-mute')!;
  const updateSound = () => {
    const icon = '/assets/ui/controls/frames/ctrl_audio_' + (sound.muted ? 'mute' : 'on') + '.png';
    mute.querySelector('img')!.src = titleSound.querySelector('img')!.src = icon;
    const label = sound.muted ? 'Enable game sounds' : 'Mute game sounds';
    mute.setAttribute('aria-pressed', String(sound.muted));
    mute.setAttribute('aria-label', label);
    mute.dataset.tip = label;
    titleSound.setAttribute('aria-pressed', String(sound.muted));
    titleSound.setAttribute('aria-label', label);
    titleSound.dataset.tip = label;
  };
  titleSound.onclick = mute.onclick = () => { sound.toggle(); updateSound(); };
  updateSound();
  const settings = bindSettings(sound);
  const setup = new NewGameModal();
  const codex = new CodexModal();
  let resume: {id:string; unit:string | null} | null = null;
  try {
    resume = JSON.parse(sessionStorage.getItem(resumeKey) ?? 'null');
    sessionStorage.removeItem(resumeKey);
  } catch { /* Ordinary starts also work without session storage. */ }
  const campaign = await chooseCampaign(setup, codex, resume?.id);
  const { playCampaign } = await import('./campaign.js');
  await playCampaign({container, sound, settings, setup, updates, resume, campaign});
}

void bootstrap().catch((error) => {
  console.error('Game startup failed', error);
  const message = document.getElementById('start-status')!;
  message.setAttribute('role', 'alert');
  message.textContent =
    'The map could not start. Check that graphics acceleration is enabled and reload.';
});

// Packaged webviews ship their own asset updates with the native application.
const nativeShell =
  '__TAURI_INTERNALS__' in window ||
  (
    window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }
  ).Capacitor?.isNativePlatform?.();
// Keep the portable launcher alive while a game tab is open, including reloads.
const desktopLauncher =
  location.hostname === '127.0.0.1' && location.port === '47931' &&
  new URLSearchParams(location.search).has('desktop');
if (desktopLauncher) {
  const session = new EventSource('/_meridian/session');
  window.addEventListener('pagehide', () => session.close(), { once: true });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) location.reload();
  });
}
if (
  import.meta.env.PROD &&
  !desktopLauncher &&
  !nativeShell &&
  /^https?:$/.test(location.protocol) &&
  'serviceWorker' in navigator
) {
  // A first visit can start playing before the offline worker takes control.
  if (!navigator.serviceWorker.controller) {
    const played = new Set<string>();
    const music = document.querySelector<HTMLAudioElement>('#soundtrack')!;
    const remember = () => played.add(new URL(music.currentSrc).pathname);
    music.addEventListener('playing', remember);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      music.removeEventListener('playing', remember);
      for (const path of played) navigator.serviceWorker.controller?.postMessage({played:path});
    }, {once:true});
  }
  void navigator.serviceWorker.register('/sw.js').then(reg => updates.watch(reg)).catch(() => {
    const status = document.getElementById('hud-toast')!;
    status.textContent = 'Offline installation unavailable. The game is available online.';
    status.classList.remove('hidden');
  });
}
