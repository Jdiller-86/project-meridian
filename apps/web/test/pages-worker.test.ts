import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { pairKey, relation, type GameState } from '@meridian/sim-core';
import worker from '../rooms/pagesWorker.mjs';
import { ordersSchema } from '../rooms/orders.mjs';

function mockDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('CREATE TABLE rooms (code TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL)');
  const db = {
    sqlite,
    afterRoomRead: undefined as (() => Promise<void>) | undefined,
    prepare(sql: string) {
      const statement = sqlite.prepare(sql);
      let args: SQLInputValue[] = [];
      const stmt = {
        bind(...params: SQLInputValue[]) {
          args = params;
          return stmt;
        },
        async first() {
          const row = statement.get(...args);
          if (sql.startsWith('SELECT data, updated_at FROM rooms')) await db.afterRoomRead?.();
          return row ?? null;
        },
        async run() {
          return { meta: { changes: Number(statement.run(...args).changes) } };
        },
      };
      return stmt;
    },
  };
  return db;
}

function postRoom(db: ReturnType<typeof mockDb>, path: string, token: string, body: unknown) {
  return worker.fetch(new Request('https://project-meridian-11s.pages.dev' + path, {
    method:'POST', headers:{'content-type':'application/json', authorization:'Bearer ' + token},
    body:JSON.stringify(body),
  }), {MERIDIAN_DB:db});
}

describe('Cloudflare Pages /rooms/v1 worker', () => {
  it('keeps both seats when two friends join the same lobby snapshot', async () => {
    const db = mockDb();
    const host = 'a'.repeat(48);
    const created = await postRoom(db,'/rooms/v1/create',host,{nation:'rome'});
    const {code} = await created.json();
    let readers = 0;
    let resume!: () => void;
    const bothRead = new Promise<void>(resolve => { resume = resolve; });
    db.afterRoomRead = async () => {
      if (++readers === 2) { db.afterRoomRead = undefined; resume(); }
      await bothRead;
    };
    const joined = await Promise.all([
      postRoom(db,'/rooms/v1/'+code+'/join','b'.repeat(48),{nation:'egypt'}),
      postRoom(db,'/rooms/v1/'+code+'/join','c'.repeat(48),{nation:'greece'}),
    ]);
    expect(joined.map(response => response.status)).toEqual([200,200]);
    const started = await postRoom(db,'/rooms/v1/'+code+'/start',host,{});
    expect(started.status).toBe(200);
    expect((await started.json()).nations.sort()).toEqual(['egypt','greece','rome']);
  });

  it('passes static requests to ASSETS, runs a multiplayer room, and round-trips bilateral diplomacy', async () => {
    const db = mockDb();
    const env = {
      MERIDIAN_DB: db,
      ASSETS: { fetch: async () => new Response('static-ok', { status: 200 }) },
    };
    const home = await worker.fetch(new Request('https://project-meridian-11s.pages.dev/'), env);
    expect(await home.text()).toBe('static-ok');

    const hostToken = 'a'.repeat(48);
    const guestToken = 'b'.repeat(48);
    const post = (path: string, token: string, body: unknown) => postRoom(db,path,token,body);

    const created = await post('/rooms/v1/create', hostToken, { nation: 'rome' });
    expect(created.status).toBe(201);
    const { code } = (await created.json()) as { code: string };
    expect(code).toMatch(/^[A-Z2-9]{6}$/);

    const joined = await post(`/rooms/v1/${code}/join`, guestToken, { nation: 'egypt' });
    expect(joined.status).toBe(200);
    expect(((await joined.json()) as { nations: string[] }).nations).toEqual(['rome', 'egypt']);

    const started = await post(`/rooms/v1/${code}/start`, hostToken, {});
    expect(started.status).toBe(200);
    expect(((await started.json()) as { phase: string }).phase).toBe('playing');

    const play = await worker.fetch(
      new Request(`https://project-meridian-11s.pages.dev/rooms/v1/${code}/play`, {
        headers: { authorization: 'Bearer ' + hostToken },
      }),
      env,
    );
    expect(play.status).toBe(200);
    const hostOpening = ((await play.json()) as { state: GameState }).state;
    const hostSettler = Object.values(hostOpening.units).find(u => u.ownerCivId === 'civ_rome' && u.typeId === 'settler')!;

    // Shared-room order schema accepts bilateral diplomacy responses/proposals and rejects negative gold.
    expect(
      ordersSchema.safeParse([
        { type: 'RESPOND_DIPLOMACY_OFFER', civId: 'civ_rome', offerId: 'offer_12', accept: true },
        {
          type: 'PROPOSE_DIPLOMACY',
          civId: 'civ_rome',
          recipientCivId: 'civ_egypt',
          kind: 'trade',
          terms: { offer: { gold: 10, resources: [] }, request: { gold: 0, resources: ['wine'] } },
        },
      ]).success,
    ).toBe(true);
    expect(
      ordersSchema.safeParse([
        {
          type: 'PROPOSE_DIPLOMACY',
          civId: 'civ_rome',
          recipientCivId: 'civ_egypt',
          kind: 'trade',
          terms: { offer: { gold: -100, resources: [] }, request: { gold: 0, resources: [] } },
        },
      ]).success,
    ).toBe(false);

    // Seed contact between the two shared seats, then drive a real proposal and
    // response through /turn. Every request below reloads the room from D1.
    const stored = JSON.parse(String(db.sqlite.prepare('SELECT data FROM rooms WHERE code = ?').get(code)!.data)) as { state: GameState };
    const [hostCiv, guestCiv] = stored.state.civs;
    stored.state.diplomacy[pairKey(hostCiv!.id, guestCiv!.id)] = {
      status: 'peace',
      met: true,
      contested: 0,
      deals: [],
    };
    db.sqlite.prepare('UPDATE rooms SET data = ? WHERE code = ?').run(JSON.stringify(stored), code);

    const proposed = await post(`/rooms/v1/${code}/turn`, hostToken, {
      revision: 0,
      orders: [{ type: 'FOUND_CITY', settlerId: hostSettler.id }, {
        type: 'PROPOSE_DIPLOMACY',
        civId: hostCiv!.id,
        recipientCivId: guestCiv!.id,
        kind: 'friendship',
      }],
    });
    expect(proposed.status).toBe(200);

    // Wrong seat: the host cannot submit a second order sheet out of turn.
    const wrongSeat = await post(`/rooms/v1/${code}/turn`, hostToken, { revision: 1, orders: [] });
    expect(wrongSeat.status).toBe(409);

    const guestPlay = await worker.fetch(
      new Request(`https://project-meridian-11s.pages.dev/rooms/v1/${code}/play`, {
        headers: { authorization: 'Bearer ' + guestToken },
      }),
      env,
    );
    expect(guestPlay.status).toBe(200);
    const guestView = await guestPlay.json() as {state:GameState; history:{title:string}[]; recapCount:number};
    const guestState = guestView.state;
    expect(guestView.recapCount).toBeGreaterThan(0);
    expect(guestView.history.slice(-guestView.recapCount).some(row => /friendship/i.test(row.title))).toBe(true);
    const offer = guestState.pendingOffers?.find(
      (o) => o.fromCivId === hostCiv!.id && o.toCivId === guestCiv!.id,
    );
    expect(offer?.kind).toBe('friendship');

    const guestSettler = Object.values(guestState.units).find(u => u.ownerCivId === guestCiv!.id && u.typeId === 'settler')!;
    const accepted = await post(`/rooms/v1/${code}/turn`, guestToken, {
      revision: 1,
      orders: [{ type: 'FOUND_CITY', settlerId: guestSettler.id },
        { type: 'RESPOND_DIPLOMACY_OFFER', civId: guestCiv!.id, offerId: offer!.id, accept: true }],
    });
    expect(accepted.status).toBe(200);

    // Reload the room as the host and verify the signed friendship survived,
    // along with the inbox being cleared.
    const hostPlay = await worker.fetch(
      new Request(`https://project-meridian-11s.pages.dev/rooms/v1/${code}/play`, {
        headers: { authorization: 'Bearer ' + hostToken },
      }),
      env,
    );
    expect(hostPlay.status).toBe(200);
    const hostState = ((await hostPlay.json()) as { state: GameState }).state;
    expect(relation(hostState, hostCiv!.id, guestCiv!.id).friendshipUntil).toBeGreaterThan(hostState.turn);
    expect(hostState.pendingOffers ?? []).toHaveLength(0);

    // A named, captured town is recognized by both seats across separate requests.
    const row = db.sqlite.prepare('SELECT data FROM rooms WHERE code = ?').get(code)!;
    const occupied = JSON.parse(String(row.data)) as {state:GameState; revision:number};
    const board = occupied.state;
    const town = structuredClone(Object.values(board.cities).find(c => c.ownerCivId === hostCiv!.id)!);
    town.id = 'occupied_town';
    town.isCapital = false;
    const free = board.map.tiles.find(t => t.ownerCivId === hostCiv!.id && t.terrain !== 'coast' && t.terrain !== 'ocean' &&
      !Object.values(board.cities).some(c => c.pos.x === t.x && c.pos.y === t.y))!;
    town.pos = {x:free.x,y:free.y};
    board.cities[town.id] = town;
    board.diplomacy[pairKey(hostCiv!.id,guestCiv!.id)] = {
      status:'war', met:true, contested:0, deals:[], aggressor:hostCiv!.id,
      warAim:{kind:'city',cityId:town.id},
    };
    db.sqlite.prepare('UPDATE rooms SET data = ? WHERE code = ?').run(JSON.stringify(occupied),code);
    const treaty = await post('/rooms/v1/' + code + '/turn', hostToken, {
      revision:occupied.revision, orders:[{type:'PROPOSE_DIPLOMACY', civId:hostCiv!.id,
        recipientCivId:guestCiv!.id,kind:'peace',settleAim:true}],
    });
    expect(treaty.status).toBe(200);
    const guestSnapshot = await worker.fetch(new Request('https://project-meridian-11s.pages.dev/rooms/v1/' + code + '/play', {
      headers:{authorization:'Bearer ' + guestToken},
    }),env);
    const pending = (await guestSnapshot.json() as {state:GameState}).state.pendingOffers?.find(o => o.settleAim);
    expect(pending?.aim).toEqual({kind:'city',cityId:town.id});
    const signed = await post('/rooms/v1/' + code + '/turn',guestToken,{
      revision:occupied.revision + 1,orders:[{type:'RESPOND_DIPLOMACY_OFFER',civId:guestCiv!.id,offerId:pending!.id,accept:true}],
    });
    expect(signed.status).toBe(200);
    const saved = JSON.parse(String(db.sqlite.prepare('SELECT data FROM rooms WHERE code = ?').get(code)!.data)).state as GameState;
    expect(relation(saved,hostCiv!.id,guestCiv!.id).status).toBe('peace');
    expect(saved.cities[town.id]?.ownerCivId).toBe(hostCiv!.id);
  });
});
