import { z } from 'zod';
import { CIV_LIST, DIFFICULTIES, GOVERNMENTS_BY_ID, SCENARIOS, TECHS_BY_ID } from '@meridian/content';
import { isEliminated, seatPerspective, STARTING_FORCES, WORLD_TYPES } from '@meridian/sim-core';
import { startMatch, submitTurn } from '../src/sharedMatch.ts';
import { ordersSchema } from './orders.mjs';

const nations = CIV_LIST.map((c) => c.id);
const roomTtl = 30 * 86400000;
const reportTtl = 90 * 86400000;
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const nationEnum = z.enum(nations);
const count = z.number().int().min(0).max(100000000);
const tech = z.enum(Object.keys(TECHS_BY_ID));
const empire = z
  .object({
    nation: nationEnum,
    era: z.number().int().min(1).max(4),
    gold: count,
    cities: count,
    population: count,
    units: count,
    culture: count,
    government: z.enum(Object.keys(GOVERNMENTS_BY_ID)).nullable(),
    research: tech.nullable(),
    technologies: z.array(tech).max(Object.keys(TECHS_BY_ID).length),
    modules: count,
  })
  .strict();
const reportSchema = z
  .object({
    build: z.string().regex(/^v\d{1,5}\.\d{1,5}\.\d{1,5}(?:\+\d{1,8}\.[a-f0-9]{7})?$/),
    scenario: z.enum(SCENARIOS.map((s) => s.id)).optional(),
    seed: z.number().int().safe(),
    difficulty: z.enum(Object.keys(DIFFICULTIES)),
    world: z.enum(WORLD_TYPES).nullable(),
    start: z.enum(STARTING_FORCES).nullable(),
    width: count.positive(),
    height: count.positive(),
    player: nationEnum,
    turn: count.positive(),
    outcome: z.enum(['playing', 'eliminated', 'domination', 'tech', 'economic', 'cultural', 'scenario']),
    winner: nationEnum.nullable(),
    civs: z.array(empire).min(1).max(CIV_LIST.length),
    battles: z.object({ won: count, lost: count, withdrew: count, shotsHit: count, shotsMissed: count }).strict(),
    discoveries: z.array(z.object({ tech, turn: count }).strict()).max(Object.keys(TECHS_BY_ID).length),
  })
  .strict();

const corsHeaders = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'Authorization, Content-Type',
  'access-control-max-age': '86400',
};

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function reply(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      'content-type': 'application/json',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

async function digest(text) {
  const bytes = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomInt(max) {
  const arr = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / max) * max;
  let value;
  do {
    crypto.getRandomValues(arr);
    value = arr[0];
  } while (value >= limit);
  return value % max;
}

function summary(room, seat, includeState) {
  const state = room.state;
  const finished = state && (state.winner || isEliminated(state, state.civs[seat]));
  const ready = !!state && (state.activeCivIndex === seat || finished);
  return {
    code: room.code,
    seat,
    nations: room.nations,
    revision: room.revision,
    active: state?.activeCivIndex ?? 0,
    turn: state?.turn ?? 1,
    phase: !state ? 'lobby' : finished ? 'finished' : 'playing',
    ...(ready && includeState ? { state: seatPerspective(state, seat), history: room.journals[seat], recapCount: room.recapCounts?.[seat] } : {}),
  };
}

async function readRoom(db, code) {
  const row = await db.prepare('SELECT data, updated_at FROM rooms WHERE code = ?').bind(code).first();
  if (!row) fail(404, 'Room not found. Check the six-character code.');
  if (Date.now() - row.updated_at > roomTtl) {
    await db.prepare('DELETE FROM rooms WHERE code = ? AND updated_at = ?').bind(code, row.updated_at).run();
    fail(404, 'Room expired.');
  }
  return row;
}

// A timestamp already exists on every stored room. Advance it even for writes in the same millisecond.
async function updateRoom(db, room, previousUpdate) {
  const updated = Math.max(Date.now(), previousUpdate + 1);
  const result = await db.prepare('UPDATE rooms SET data = ?, updated_at = ? WHERE code = ? AND updated_at = ?')
    .bind(JSON.stringify(room), updated, room.code, previousUpdate).run();
  return result.meta.changes === 1;
}

async function storeCampaignReport(db, key, body) {
  const parsed = reportSchema.safeParse(body);
  if (!parsed.success) return 400;
  const { scenario, seed, difficulty, world, start, width, height, player, ...point } = parsed.data;
  const seenNations = new Set(point.civs.map((c) => c.nation));
  if (
    (point.outcome === 'scenario' && (!scenario || point.winner !== player)) ||
    (scenario && !['playing', 'eliminated', 'scenario'].includes(point.outcome)) ||
    seenNations.size !== point.civs.length ||
    !seenNations.has(player) ||
    (point.winner && !seenNations.has(point.winner)) ||
    (point.winner === null) !== ['playing', 'eliminated'].includes(point.outcome)
  ) {
    return 400;
  }
  const now = Date.now();
  const row = await db.prepare('SELECT data FROM campaign_reports WHERE id = ?').bind(key).first();
  let report;
  if (row) {
    report = JSON.parse(row.data);
  } else {
    await db.prepare('DELETE FROM campaign_reports WHERE updated_at < ?').bind(now - reportTtl).run();
    const total = await db.prepare('SELECT COUNT(*) AS n FROM campaign_reports').first();
    if ((total?.n ?? 0) >= 1024) return 503;
    report = { schema: 1, scenario, seed, difficulty, world, start, width, height, player, firstReceived: new Date(now).toISOString(), points: [] };
  }
  if (report.seed !== seed || report.player !== player || report.scenario !== scenario) return 400;
  const last = report.points.at(-1);
  if (last && last.outcome !== 'playing' && (point.turn >= last.turn || point.outcome !== 'playing')) return 200;
  if (last && point.turn < last.turn && point.outcome !== 'playing') return 200;
  const idx = report.points.findIndex((p) => p.turn === point.turn);
  if (idx >= 0) report.points[idx] = point;
  else report.points.push(point);
  report.points.sort((a, b) => a.turn - b.turn);
  if (report.points.length > 96) report.points.splice(1, report.points.length - 96);
  report.updated = new Date(now).toISOString();
  await db
    .prepare('INSERT INTO campaign_reports (id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
    .bind(key, JSON.stringify(report), now)
    .run();
  return 200;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/rooms/v1/')) {
      return env.ASSETS.fetch(request);
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }
    try {
      const db = env.MERIDIAN_DB;
      if (!db) fail(503, 'Room storage is not configured.');
      const route = /^\/rooms\/v1\/(create|campaign-report|[A-Z2-9]{6})(?:\/(seats|join|start|turn|play))?$/.exec(url.pathname);
      if (!route) fail(404, 'Unknown room request.');
      const [, code, action] = route;
      const isReport = code === 'campaign-report';
      if (isReport && action) fail(404, 'Unknown request.');
      const isPost = isReport || code === 'create' || ['join', 'start', 'turn'].includes(action);
      if (request.method !== (isPost ? 'POST' : 'GET')) fail(405, 'Unsupported room request.');
      const token = (request.headers.get('authorization') || '').replace(/^Bearer /, '');
      if (!/^[a-f0-9]{48}$/.test(token)) fail(403, 'Return using the browser that claimed this seat.');
      const key = await digest(token);

      let body = {};
      if (isPost) {
        if (request.headers.get('content-type') !== 'application/json') fail(415, 'Expected JSON.');
        const text = await request.text();
        if (text.length > (isReport ? 16 : 96) * 1024) fail(413, 'Request is too large.');
        try {
          body = JSON.parse(text);
        } catch {
          fail(400, 'Invalid order sheet.');
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'Invalid order sheet.');
      }

      if (isReport) {
        const status = await storeCampaignReport(db, await digest('report/' + token), body);
        return reply(status, { accepted: status === 200 });
      }

      if (code === 'create' && !action) {
        if (!nations.includes(body.nation)) fail(400, 'Choose a civilization.');
        await db.prepare('DELETE FROM rooms WHERE updated_at < ?').bind(Date.now() - roomTtl).run();
        const active = await db.prepare('SELECT COUNT(*) AS n FROM rooms').first();
        if ((active?.n ?? 0) >= 96) fail(503, 'All campaign tables are occupied. Try again later.');
        for (let attempt = 0; attempt < 16; attempt++) {
          const candidate = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('');
          const room = { code: candidate, seats: [key], nations: [body.nation], revision: 0, state: null };
          const result = await db.prepare('INSERT INTO rooms (code, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(code) DO NOTHING')
            .bind(candidate, JSON.stringify(room), Date.now()).run();
          if (result.meta.changes === 1) return reply(201, summary(room, 0, false));
        }
        fail(503, 'Could not allocate room code. Try again.');
      }

      const receipt = action === 'turn' ? await digest(JSON.stringify([body.revision, body.orders])) : null;
      for (let attempt = 0; attempt < 8; attempt++) {
        const snapshot = await readRoom(db, code);
        const room = JSON.parse(snapshot.data);
        let seat = room.seats.indexOf(key);
        if (action === 'seats') {
          if (room.state || room.seats.length >= 6) fail(409, 'This room is full or already playing.');
          return reply(200, { code, nations: room.nations });
        }
        if (action === 'join' && seat < 0) {
          if (room.state || room.seats.length >= 6) fail(409, 'This room is full or already playing.');
          if (!nations.includes(body.nation) || room.nations.includes(body.nation)) {
            fail(400, 'This civilization is already seated. Choose another.');
          }
          seat = room.seats.length;
          room.seats.push(key);
          room.nations.push(body.nation);
        } else {
          if (seat < 0) fail(403, 'This seat belongs to another browser.');
          if (action === 'start') {
            if (seat !== 0 || room.seats.length < 2) fail(403, 'The host can start once another player joins.');
            if (room.state) return reply(200, summary(room, seat, false));
            Object.assign(room, startMatch(randomInt(0x7fffffff), room.nations));
          } else if (action === 'turn') {
            if (room.receipts?.[seat] === receipt) return reply(200, summary(room, seat, false));
            if (!room.state || body.revision !== room.revision || room.state.activeCivIndex !== seat || room.state.winner) {
              fail(409, 'The table has moved on. Reopen your seat to see the current turn.');
            }
            const orders = ordersSchema.safeParse(body.orders);
            if (!orders.success) fail(400, 'Invalid field orders. Reload to review your turn.');
            try {
              Object.assign(room, submitTurn(room, seat, orders.data));
            } catch {
              fail(400, 'These orders could not be accepted. Reopen the turn and review them.');
            }
            room.revision++;
            (room.receipts ??= [])[seat] = receipt;
          } else {
            return reply(200, summary(room, seat, action === 'play'));
          }
        }
        if (await updateRoom(db, room, snapshot.updated_at)) return reply(200, summary(room, seat, false));
        // A different seat just wrote. Validate this same request against the new roster or turn.
      }
      fail(409, 'The table is busy. Try again.');
    } catch (e) {
      return reply(e.status || 500, { error: e.status ? e.message : 'The room could not be saved. Please try again.' });
    }
  },
};
