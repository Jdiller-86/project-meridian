import { describe, expect, it } from 'vitest';
import { pairKey, relation, type GameState } from '@meridian/sim-core';
import worker from '../rooms/pagesWorker.mjs';
import { ordersSchema } from '../rooms/orders.mjs';

function mockDb() {
  const rooms = new Map<string, { data: string; updated_at: number }>();
  const reports = new Map<string, { data: string; updated_at: number }>();
  return {
    rooms,
    reports,
    prepare(sql: string) {
      let args: unknown[] = [];
      const stmt = {
        bind(...params: unknown[]) {
          args = params;
          return stmt;
        },
        async first() {
          if (sql.includes('SELECT data, updated_at FROM rooms')) return rooms.get(String(args[0])) ?? null;
          if (sql.includes('SELECT 1 FROM rooms')) return rooms.has(String(args[0])) ? { 1: 1 } : null;
          if (sql.includes('SELECT COUNT(*) AS n FROM rooms')) return { n: rooms.size };
          if (sql.includes('SELECT data FROM campaign_reports')) return reports.get(String(args[0])) ?? null;
          if (sql.includes('SELECT COUNT(*) AS n FROM campaign_reports')) return { n: reports.size };
          return null;
        },
        async run() {
          if (sql.includes('INSERT INTO rooms')) rooms.set(String(args[0]), { data: String(args[1]), updated_at: Number(args[2]) });
          else if (sql.includes('DELETE FROM rooms WHERE code')) rooms.delete(String(args[0]));
          else if (sql.includes('INSERT INTO campaign_reports')) reports.set(String(args[0]), { data: String(args[1]), updated_at: Number(args[2]) });
          return { success: true };
        },
      };
      return stmt;
    },
  };
}

describe('Cloudflare Pages /rooms/v1 worker', () => {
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
    const post = (path: string, token: string, body: unknown) =>
      worker.fetch(
        new Request('https://project-meridian-11s.pages.dev' + path, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
          body: JSON.stringify(body),
        }),
        env,
      );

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
    expect(((await play.json()) as { state?: unknown }).state).toBeTruthy();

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
    const stored = JSON.parse(db.rooms.get(code)!.data) as { state: GameState };
    const [hostCiv, guestCiv] = stored.state.civs;
    stored.state.diplomacy[pairKey(hostCiv!.id, guestCiv!.id)] = {
      status: 'peace',
      met: true,
      contested: 0,
      deals: [],
    };
    db.rooms.set(code, { data: JSON.stringify(stored), updated_at: Date.now() });

    const proposed = await post(`/rooms/v1/${code}/turn`, hostToken, {
      revision: 0,
      orders: [{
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
    const guestState = ((await guestPlay.json()) as { state: GameState }).state;
    const offer = guestState.pendingOffers?.find(
      (o) => o.fromCivId === hostCiv!.id && o.toCivId === guestCiv!.id,
    );
    expect(offer?.kind).toBe('friendship');

    const accepted = await post(`/rooms/v1/${code}/turn`, guestToken, {
      revision: 1,
      orders: [{ type: 'RESPOND_DIPLOMACY_OFFER', civId: guestCiv!.id, offerId: offer!.id, accept: true }],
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
  });
});
