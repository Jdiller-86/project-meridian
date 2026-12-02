import { CIV_LIST, CIVS_BY_ID } from '@meridian/content';
import { applyCommand, isEliminated, seatPerspective, type GameState, type PlayerCommand } from '@meridian/sim-core';
import { startMatch, submitTurn, type Match } from '../sharedMatch.js';
import { deleteCompressedJson, loadCompressedJson, saveCompressedJson } from '../storage/saveStore.js';
import { campaignEvents, type HistoryEntry } from './eventHistory.js';
import type { CartographyDropdown } from './CartographyDropdown.js';
import './sharedTable.css';

interface Table { id:string; token?:string; nations:string[] }
interface LocalMatch extends Match { revision:number }
interface Status {
  revision:number; seat:number; active:number; phase:'lobby'|'playing'|'finished'; turn:number;
  nations:string[]; code:string; state?:GameState; history?:HistoryEntry[]; recapCount?:number;
}
export interface SharedSession {
  id:string;
  takeRecap:() => HistoryEntry[];
  label:string; showRoster:() => void; record:(order:PlayerCommand) => void; finish:() => Promise<void>;
}
type Launch = {state:GameState; history:HistoryEntry[]; shared:SharedSession};
const prefix = 'meridian.table.';
const desktopLauncher = location.hostname === '127.0.0.1' && location.port === '47931' && new URLSearchParams(location.search).has('desktop');
const online = location.protocol === 'https:' || desktopLauncher || (import.meta.env.DEV && import.meta.env.VITE_ROOM_TEST === '1');
const roomsBase = desktopLauncher || (import.meta.env.DEV && import.meta.env.VITE_ROOM_TEST === '1')
  ? '/rooms/v1/'
  : 'https://project-meridian-11s.pages.dev/rooms/v1/';
function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(prefix + key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
const tables = (): Table[] => {
  const parsed = readJson<unknown>('seats', []);
  return Array.isArray(parsed) ? parsed.filter((t): t is Table => !!t && typeof (t as Table).id === 'string' && Array.isArray((t as Table).nations)) : [];
};
const save = (key:string,value:unknown) => localStorage.setItem(prefix+key,JSON.stringify(value));
const remember = (table:Table) => save('seats',[table,...tables().filter(t => t.id !== table.id)]);
async function loadLocal(id: string): Promise<LocalMatch | null> {
  const stored = await loadCompressedJson<LocalMatch>(id);
  if (stored) return stored;
  const legacy = readJson<LocalMatch | null>(id, null);
  if (legacy) {
    await saveCompressedJson(id, legacy);
    localStorage.removeItem(prefix + id);
  }
  return legacy;
}
async function saveLocal(id: string, match: LocalMatch): Promise<void> {
  await saveCompressedJson(id, match);
  localStorage.removeItem(prefix + id);
}
const name = (nation:string) => CIVS_BY_ID[nation]?.name ?? nation;
const portrait = (nation:string) => '/assets/diplomacy/'+nation+'.webp';
const random = () => Array.from(crypto.getRandomValues(new Uint8Array(24)),n=>n.toString(16).padStart(2,'0')).join('');
async function request(path:string,token:string,body?:unknown): Promise<Status> {
  const response = await fetch(roomsBase+path,{method:body ? 'POST':'GET', cache:'no-store', credentials:'omit',
    headers:{Authorization:'Bearer '+token,...(body ? {'Content-Type':'application/json'}:{})},
    body:body ? JSON.stringify(body):undefined, signal:AbortSignal.timeout(12000)});
  const data = await response.json().catch(()=>null);
  if (!response.ok || !data?.code) throw new Error(data?.error || 'Room service is unavailable. Try again shortly.');
  return data;
}
async function localStatus(table:Table, includeState:boolean): Promise<Status> {
  const game = await loadLocal(table.id);
  if (!game) throw new Error('This campaign is no longer saved on this device.');
  const ended = !!game.state.winner || game.state.civs.slice(0,table.nations.length).every(c=>isEliminated(game.state,c));
  const winnerSeat = game.state.civs.findIndex(c => c.id === game.state.winner?.civId);
  const seat = ended ? (winnerSeat >= 0 && winnerSeat < table.nations.length ? winnerSeat : 0) : game.state.activeCivIndex;
  return {code:table.id,seat,active:seat,revision:game.revision,nations:table.nations,turn:game.state.turn,
    phase:ended ? 'finished':'playing',
    ...(includeState ? {state:seatPerspective(game.state,seat),history:game.journals[seat],recapCount:game.recapCounts?.[seat]}:{})};
}

export function bindSharedTable(enter:(game:Launch)=>void) {
  const dialog = document.querySelector<HTMLDialogElement>('#shared-table')!;
  const body = document.getElementById('table-body')!, message = document.getElementById('table-message')!;
  const close = document.getElementById('table-close')!;
  let timer = 0, screen = 0;
  function heading(title:string,kicker='Campaign table',nation?:string) {
    screen++;
    clearTimeout(timer);
    body.replaceChildren();
    message.textContent='';
    document.getElementById('table-kicker')!.textContent=kicker;
    document.getElementById('table-title')!.textContent=title;
    document.querySelector<HTMLImageElement>('#table-portrait')!.src=nation ? portrait(nation):'/assets/title/rose.webp';
  }
  function text(tag:string,copy:string) {
    const el=document.createElement(tag); el.textContent=copy; body.append(el); return el;
  }
  function button(copy:string, work:()=>void|Promise<void>, primary=false) {
    const el=document.createElement('button');
    el.className='hud-btn'+(primary ? ' hud-btn-primary':''); el.textContent=copy;
    el.onclick=async () => {
      if (el.disabled) return;
      el.disabled=true; body.inert=true; close.setAttribute('aria-disabled','true'); message.textContent='';
      try { await work(); } catch(e) {message.textContent=e instanceof Error ? e.message:'Please try again.';}
      finally {el.disabled=false;body.inert=false;close.removeAttribute('aria-disabled');}
    };
    body.append(el); return el;
  }
  function nationField(label:string,exclude:string[] = []) {
    const field=document.createElement('cartography-dropdown') as CartographyDropdown;
    text('strong',label); body.append(field);
    field.configure(label,CIV_LIST.filter(c=>!exclude.includes(c.id)).map(c=>[c.id,c.name,portrait(c.id)]));
    return field;
  }
  function roster(nations:string[], roles?:string[]) {
    const list=document.createElement('ul'); list.className='table-roster'; list.setAttribute('aria-label','Seated civilizations');
    nations.forEach((n,i)=>{
      const item=document.createElement('li'),head=document.createElement('img'),copy=document.createElement('span'),role=document.createElement('small');
      head.src=portrait(n);head.alt='';role.textContent=roles?.[i] ?? (i===0 ? 'Host':'Player '+(i+1));
      copy.append(name(n),role);item.append(head,copy);list.append(item);
    });
    body.append(list);
  }
  function launch(table:Table,s:Status) {
    let state=s.state!;
    let history=[...(s.history ?? [])];
    const recapKey=table.id+'.recap.'+s.seat;
    let recap=s.recapCount ? history.slice(-s.recapCount) : [];
    const draftKey=table.id+'.draft.'+s.seat;
    const draft=readJson<{revision?:number; orders?:PlayerCommand[]} | null>(draftKey, null);
    let orders:PlayerCommand[] = draft?.revision === s.revision && Array.isArray(draft.orders) ? draft.orders : [];
    for (const order of orders) {
      const result=applyCommand(state,order);
      if (result.events.some(e=>e.type==='COMMAND_REJECTED')) {
        // Clear stale or incompatible drafts instead of permanently locking the player out of their seat.
        localStorage.removeItem(prefix + draftKey);
        state = s.state!;
        history = [...(s.history ?? [])];
        orders = [];
        break;
      }
      history.push(...campaignEvents(state,result.nextState,result.events).records);
      state=result.nextState;
    }
    const shared:SharedSession={
      id:table.id,
      takeRecap() {
        if (!recap.length || readJson<number>(recapKey,-1) === s.revision) return [];
        const entries = recap;
        recap = [];
        try { save(recapKey,s.revision); } catch { /* Keep the recap available once in this session. */ }
        return entries;
      },
      label:(table.token ? 'Room '+table.id : 'Hot seat')+' · '+name(s.nations[s.seat]!),
      showRoster() {
        heading('Campaign table',table.token ? 'Room '+table.id : 'Hot seat',s.nations[s.seat]);
        const nations=state.civs.filter(c=>c.templateId!=='barbarians');
        roster(nations.map(c=>c.templateId),nations.map((c,i)=>isEliminated(state,c) ? 'Eliminated' :
          i===s.seat ? 'Your seat' : i<s.nations.length ? 'Player '+(i+1) : 'AI'));
        text('p','End Turn passes the atlas to the next player. Your unfinished orders stay in this browser.');
        close.setAttribute('aria-label','Close campaign table');
        dialog.showModal();
      },
      record(order) {
        if (orders.length >= 256) throw new Error('The order sheet is full. End the turn to send it.');
        const updated=[...orders,order];
        if (JSON.stringify(updated).length>90*1024) throw new Error('The order sheet is full. End the turn to send it.');
        save(draftKey,{revision:s.revision,orders:updated});
        orders.push(order);
      },
      async finish() {
        if (table.token) {
          await request(table.id+'/turn',table.token,{revision:s.revision,orders});
        } else {
          await navigator.locks.request(prefix+table.id, async () => {
            const game = await loadLocal(table.id);
            if (!game || game.revision !== s.revision) return;
            await saveLocal(table.id,{...submitTurn(game,s.seat,orders),revision:s.revision+1});
          });
        }
        sessionStorage.setItem(prefix+'handoff',table.id);
        document.body.classList.add('table-handoff');
        location.reload();
      },
    };
    dialog.close();
    enter({state,history,shared});
  }
  async function visit(table:Table) {
    heading(table.token ? 'Room '+table.id : 'Pass the atlas');
    const generation=screen;
    async function refresh() {
      let s:Status;
      try {s=table.token ? await request(table.id,table.token) : await localStatus(table,false);}
      catch(e) {
        if (screen !== generation) return;
        message.textContent=e instanceof Error ? e.message:'Connection interrupted.';
        timer=window.setTimeout(refresh,12000);
        return;
      }
      if (screen !== generation || !dialog.open) return;
      const ready=s.phase !== 'lobby' && (s.phase === 'finished' || s.active===s.seat);
      const fingerprint=[s.phase,s.revision,s.active,...s.nations].join('/');
      if (body.dataset.tableState !== fingerprint || !body.children.length) {
        body.replaceChildren();body.dataset.tableState=fingerprint;
        const nation=s.nations[s.seat]!;
        document.querySelector<HTMLImageElement>('#table-portrait')!.src=portrait(nation);
        document.getElementById('table-kicker')!.textContent=table.token ? 'Private campaign · '+name(nation) : 'Hot seat · Turn '+s.turn;
        document.getElementById('table-title')!.textContent=table.token ? 'Room '+table.id : 'Pass to '+name(nation);
        if (s.phase==='lobby') {
          text('p','Share the code with your friends. The host starts when everyone is seated.');
          text('strong',s.nations.length+' of 6 seated');
          roster(s.nations);
          button('Copy room code',async()=>{await navigator.clipboard.writeText(table.id);message.textContent='Room code copied.';});
          if (s.seat===0 && s.nations.length>=2) button('Start campaign · '+(6-s.nations.length)+' AI',async()=>{
            await request(table.id+'/start',table.token!,{}); await visit(table);
          },true);
        } else {
          text('p',s.phase==='finished' ? 'The campaign has ended.' : ready ? (table.token ?
            'Your orders are due for turn '+s.turn+'.' : 'Give the device to the player leading '+name(nation)+'. Open the map when ready.') :
            name(s.nations[s.active]!)+' is taking turn '+s.turn+'. You can return later using this browser.');
          if (ready) button(s.phase==='finished' ? 'View outcome' : 'Open my map',async () => {
            const play=table.token ? await request(table.id+'/play',table.token) : await localStatus(table,true);
            if (!play.state || play.seat !== s.seat || play.revision !== s.revision) return visit(table);
            launch(table,play);
          },true);
        }
      }
      if (!ready && table.token) timer=window.setTimeout(refresh,document.hidden ? 30000:6000);
    }
    await refresh();
  }
  function setup(mode:'local'|'create'|'join') {
    heading(mode==='local' ? 'Hot seat' : mode==='create' ? 'Create a room':'Join a room');
    text('p',mode==='local' ? 'Seat two to six players on this device. AI leads the remaining civilizations.' :
      mode==='create' ? 'Invite up to five friends. AI fills the open seats when you start. Rooms last 30 days after the last handoff.' :
      'Enter the six-character code from your host. This browser will remember your seat.');
    if (mode==='join') {
      const input=document.createElement('input');
      input.maxLength=6; input.autocomplete='off'; input.spellcheck=false; input.placeholder='Room code'; input.setAttribute('aria-label','Room code');
      input.oninput=()=>{input.value=input.value.toUpperCase().replace(/\s/g,'');}; body.append(input);
      const find=button('Find room',async()=>{
        const code=input.value.trim().toUpperCase();
        if (!/^[A-Z2-9]{6}$/.test(code)) throw new Error('Enter a six-character room code.');
        const known=tables().find(t=>t.id===code);
        if (known) return visit(known);
        const token=random();
        const listing=await request(code+'/seats',token);
        heading('Room '+code,'Choose a seat');
        roster(listing.nations);
        const field=nationField('Your civilization',listing.nations);
        button('Claim my seat',async()=>{
          const s=await request(code+'/join',token,{nation:field.value});
          const table={id:code,token,nations:s.nations};
          remember(table);await visit(table);
        },true);
        button('Back',()=>setup('join'));
      },true);
      input.onkeydown=e=>{if(e.key==='Enter')find.click();};
      button('Back',home);input.focus();return;
    }
    const first=nationField(mode==='local' ? 'Player 1':'Your civilization');
    const fields=[first];
    if (mode==='local') {
      const second=nationField('Player 2');
      second.value=CIV_LIST.find(c=>c.id!==first.value)!.id;
      fields.push(second);
      const add=button('Add player',()=>{
        const taken=fields.map(f=>f.value);
        const f=nationField('Player '+(fields.length+1));
        f.value=CIV_LIST.find(c=>!taken.includes(c.id))!.id;
        fields.push(f);
        add.before(f.previousElementSibling!,f);
        add.hidden=fields.length===6;
        remove.hidden=false;
      });
      const remove=button('Remove last player',()=>{
        const f=fields.pop()!;
        f.previousElementSibling!.remove();f.remove();add.hidden=false;remove.hidden=fields.length===2;
      });
      remove.hidden=true;
    }
    button(mode==='local' ? 'Start hot seat' : 'Create private room',async()=>{
      let table:Table;
      if (mode==='local') {
        const nations=fields.map(f=>f.value);
        if (new Set(nations).size!==nations.length) throw new Error('Each player needs a different civilization.');
        table={id:'local-'+random().slice(0,12),nations};
        await saveLocal(table.id,{...startMatch(crypto.getRandomValues(new Uint32Array(1))[0]!,nations),revision:0});
      } else {
        const token=random();
        const s=await request('create',token,{nation:first.value});
        table={id:s.code,token,nations:s.nations};
      }
      remember(table);await visit(table);
    },true);
    button('Back',home);
  }
  function home() {
    heading('Multiplayer');
    text('p',online ? 'Play a friend by room code, or take turns on one device.' : 'Take turns leading rival civilizations on this device.');
    if (online) {button('Create a room',()=>setup('create'),true);button('Join a room',()=>setup('join'));}
    button('Hot seat',()=>setup('local'),!online);
    const saved=tables().filter(t=>online || !t.token);
    if (saved.length) text('h3','Your campaigns');
    for (const t of saved) {
      const title=t.token ? 'Room '+t.id:t.nations.map(name).join(' & ');
      button(title,()=>visit(t));
      const remove=button('Forget',()=>{
        heading('Forget this campaign?');
        text('p',t.token ? 'Removing this seat from this browser ends your access to room '+t.id+'.' : 'This removes the saved hot seat campaign for '+title+'.');
        button('Keep campaign',home,true);
        button('Forget campaign',async()=>{
          save('seats',tables().filter(row=>row.id!==t.id));
          await deleteCompressedJson(t.id).catch(() => undefined);
          for (const key of [t.id,...Array.from({length:6},(_,i)=>[t.id+'.draft.'+i,t.id+'.recap.'+i]).flat()]) localStorage.removeItem(prefix+key);
          home();
        });
      });
      const row=document.createElement('div');row.className='table-saved';row.append(remove.previousElementSibling!,remove);body.append(row);
    }
  }
  close.onclick=()=>{if (!body.inert) dialog.close();};
  dialog.addEventListener('cancel',e=>{if (body.inert) e.preventDefault();});
  dialog.addEventListener('close',()=>{screen++;clearTimeout(timer);});
  document.getElementById('start-shared')!.onclick=()=>{dialog.showModal();home();};
  const id=sessionStorage.getItem(prefix+'handoff');
  sessionStorage.removeItem(prefix+'handoff');
  const previous=id && tables().find(t=>t.id===id);
  if (previous) {dialog.showModal();void visit(previous);}
}
