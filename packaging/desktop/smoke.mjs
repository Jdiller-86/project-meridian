// Run against the packaged executable and a Chromium-based browser, using Node 22+.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const [executable, browser, version] = process.argv.slice(2);
const base = 'http://127.0.0.1:47931';
const profile = await mkdtemp(join(tmpdir(), 'meridian-smoke-'));
const launcher = spawn(executable, ['--no-browser'], { stdio: 'inherit' });
let chrome, ws;
async function until(check, label, timeout = 60000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await delay(150);
  }
  throw Error('Timed out waiting for ' + label);
}
try {
  await until(async () => {
    const res = await fetch(base + '/_meridian/version').catch(() => null);
    return res && (await res.text()) === 'Project Meridian ' + version;
  }, 'packaged game');
  chrome = spawn(browser, [
    '--headless=new', '--no-first-run', '--disable-extensions', '--no-proxy-server',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, 'about:blank',
  ], { stdio: 'ignore' });
  const port = await until(async () =>
    (await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split(/\r?\n/)[0],
  'browser port');
  const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  const page = targets.find(target => target.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let seq = 0;
  const pending = new Map(), errors = [];
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.text);
    if (msg.method === 'Network.responseReceived' && msg.params.response.status >= 400)
      errors.push(msg.params.response.url);
    if (msg.id) {
      const callback = pending.get(msg.id);
      pending.delete(msg.id);
      callback(msg);
    }
  };
  function call(method, params = {}) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      pending.set(id, msg => msg.error ? reject(Error(msg.error.message)) : resolve(msg.result));
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function js(expression) {
    const result = await call('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description);
    return result.result.value;
  }
  await call('Runtime.enable');
  await call('Network.enable');
  await call('Page.navigate', { url: base + '/?desktop' });
  const visible = expr => until(() => js(expr), expr);
  const click = id => js('document.getElementById(' + JSON.stringify(id) + ').click()');
  await visible('!!document.querySelector("#campaign-choices:not([inert])")');
  await click('start-new');
  await visible('document.querySelector("#campaign-setup").open');
  await js('document.querySelector("#setup-player [role=combobox]").click()');
  await js('[...document.querySelectorAll("#setup-player [role=option]")].find(el => el.textContent === "Rome").click()');
  await js('document.querySelector("#campaign-seed").value = "42"');
  await js('document.querySelector("#campaign-setup form").requestSubmit()');
  await visible('document.querySelector("#guide-invitation").open');
  await js('document.querySelector("#guide-invitation").close("skip")');
  await visible('!document.querySelector("#guide-invitation").open && document.querySelector("#unit-field-note").textContent.includes("Found City")');
  await visible('!!document.querySelector("canvas") && !document.querySelector("#hud").inert');
  await visible('document.querySelector("#unit-name").textContent === "Settler"');
  await click('btn-found-city');
  await visible('!document.querySelector("#map-orders").hidden');
  await js('document.querySelector("[data-map-order^=pick-]").click()');
  await visible('document.querySelector("#map-orders-status").textContent.length > 0');
  await click('btn-tech');
  await js('document.querySelector("[data-map-order=tree]").click()');
  await js('document.querySelector("[data-tech=pottery] .tech-choice").click()');
  await visible('document.querySelector("#btn-tech").textContent.includes("Pottery")');
  await js('if(document.querySelector("#tech-modal").open) document.querySelector("#tech-modal").close()');
  await js('document.querySelector("[data-map-order=close]").click()');
  await click('btn-codex');
  await visible('document.querySelector("#codex-modal").open');
  await js('document.querySelector("#codex-modal [data-close]").click()');
  await click('btn-tech');
  await visible('!document.querySelector("#map-orders").hidden && !!document.querySelector(".current-discovery progress") && !document.querySelector("#tech-modal").open');
  await js('document.querySelector("[data-map-order=tree]").click()');
  await visible('document.querySelector("#tech-modal").open');
  await js('document.querySelector("#tech-modal [data-close]").click()');
  await js('document.querySelector("[data-map-order=close]").click()');
  await click('btn-history');
  await visible('document.querySelector("#event-history").open && document.querySelector(".chronicle-pages").textContent.includes("Rome founded")');
  await js('document.querySelector("#event-history button").click()');
  await click('btn-save');
  await visible('document.querySelector("#save-library[open] .folio-body:not([inert])")');
  await js('document.querySelector("#save-name").value = "Smoke checkpoint"');
  await js('document.querySelector("#new-save").requestSubmit()');
  await visible('document.querySelector("#hud-toast").textContent === "Game saved"');
  await visible('document.querySelector("#btn-end-turn").textContent.includes("Give orders")');
  await click('btn-end-turn');
  await visible('document.querySelector("#unit-name").textContent === "Warrior"');
  await click('btn-skip-unit');
  await visible('document.querySelector("#btn-end-turn span").textContent === "End Turn"');
  await click('btn-end-turn');
  await until(async () => {
    await js('document.querySelector("#event-notice[open] button")?.click()');
    return js('Number(document.querySelector("#hud-turn").textContent) === 2 && !document.querySelector("#hud").hasAttribute("aria-busy")');
  }, 'turn two after acknowledging campaign events');
  await click('btn-load');
  await visible('document.querySelector("#save-list [data-kind=manual] .save-actions button")');
  await js('document.querySelector("#save-list [data-kind=manual] .save-actions button").click()');
  await visible('document.querySelector("#hud-toast").textContent === "Loaded Smoke checkpoint" && document.querySelector("#hud-turn").textContent === "1"');
  assert.deepEqual(errors, []);
  await call('Page.navigate', { url: 'about:blank' });
  await until(() => launcher.exitCode === 0, 'launcher to exit after the last tab closed', 20000);
  console.log('Passed map startup, Codex, tech tree, event history, end turn, save/load, and launcher shutdown.');
} finally {
  ws?.close();
  chrome?.kill();
  if (launcher.exitCode === null) launcher.kill();
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
}
