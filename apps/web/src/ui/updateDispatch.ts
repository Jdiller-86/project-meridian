export const resumeKey = 'meridian-update-campaign';

function ask(worker: ServiceWorker, message: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timeout = window.setTimeout(() => {
      channel.port1.close();
      reject(new Error('Update unavailable. Please try again.'));
    }, 10000);
    channel.port1.onmessage = event => {
      clearTimeout(timeout);
      channel.port1.close();
      resolve(event.data);
    };
    worker.postMessage(message, [channel.port2]);
  });
}

async function activate(worker: ServiceWorker) {
  const result = await ask(worker, 'update-apply');
  if (result !== 'ready') throw new Error(result);
  await new Promise<void>((resolve, reject) => {
    const finish = () => {
      if (navigator.serviceWorker.controller !== worker) return;
      clearTimeout(timer);
      navigator.serviceWorker.removeEventListener('controllerchange', finish);
      resolve();
    };
    const timer = window.setTimeout(() => {
      navigator.serviceWorker.removeEventListener('controllerchange', finish);
      reject(new Error('Update not yet active. Please try again.'));
    }, 15000);
    navigator.serviceWorker.addEventListener('controllerchange', finish);
    finish();
  });
  location.reload();
}

export class UpdateDispatch {
  private panel = document.querySelector<HTMLElement>('#update-dispatch')!;
  private apply = document.querySelector<HTMLButtonElement>('#dispatch-apply')!;
  private later = document.querySelector<HTMLButtonElement>('#dispatch-later')!;
  private message = document.querySelector<HTMLElement>('#dispatch-message')!;
  private worker?: ServiceWorker;
  private campaign?: (activateUpdate: () => Promise<void>) => Promise<void>;
  private version = '';
  private dismissed = '';

  constructor() {
    this.later.onclick = () => {
      this.dismissed = this.version;
      try { sessionStorage.setItem('meridian-update-later', this.version); } catch { /* In-memory fallback. */ }
      this.panel.hidden = true;
      document.querySelector<HTMLElement>('#app canvas')?.focus();
    };
    this.apply.onclick = async () => {
      const worker = this.worker;
      if (!worker) return;
      this.apply.disabled = this.later.disabled = true;
      const choices = document.querySelector<HTMLElement>('#campaign-choices')!;
      if (!this.campaign && choices.inert) {
        this.apply.disabled = this.later.disabled = false;
        return;
      }
      if (!this.campaign) choices.inert = true;
      try {
        const result = await ask(worker, 'update-check');
        if (result !== 'ready') throw new Error(result);
        if (this.campaign) {
          this.message.textContent = 'Saving your campaign…';
          await this.campaign(() => activate(worker));
        } else await activate(worker);
      } catch (error) {
        this.message.textContent = error instanceof Error ? error.message : 'Update unavailable. Please try again.';
        this.apply.disabled = this.later.disabled = false;
        if (!this.campaign) choices.inert = false;
      }
    };
  }

  watch(reg: ServiceWorkerRegistration) {
    const ready = async () => {
      const worker = reg.waiting;
      if (!worker || !navigator.serviceWorker.controller) return;
      const version = await ask(worker, 'update-version').catch(() => '');
      if (!version || worker !== reg.waiting) return;
      this.worker = worker;
      this.version = version;
      document.querySelector('#dispatch-title')!.textContent = 'Update ready · ' + version;
      if (!this.campaign) this.panel.hidden = false;
    };
    const observe = () => reg.installing?.addEventListener('statechange', () => { if (reg.waiting) void ready(); });
    reg.addEventListener('updatefound', observe);
    observe();
    void ready();
    const check = () => { if (!document.hidden) void reg.update().catch(() => {}); };
    window.setInterval(check, 5 * 60_000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('online', check);
  }

  enterCampaign(save: NonNullable<UpdateDispatch['campaign']>) {
    this.campaign = save;
    this.panel.hidden = true;
    this.message.textContent = '';
    this.later.hidden = false;
    this.apply.textContent = 'Save & update';
    try { this.dismissed = sessionStorage.getItem('meridian-update-later') ?? ''; } catch { /* Optional preference. */ }
    document.getElementById('hud')!.append(this.panel);
  }

  startTurn() {
    if (this.worker && this.dismissed !== this.version) this.panel.hidden = false;
  }
}
