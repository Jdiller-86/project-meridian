import { createServer } from 'node:http';
import { randomInt, createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync, renameSync, unlinkSync, statSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { CIV_LIST } from '@meridian/content';
import { isEliminated, seatPerspective } from '@meridian/sim-core';
import { startMatch, submitTurn } from '../src/sharedMatch.ts';
import { ordersSchema } from './orders.mjs';
import { campaignArchive } from './campaignReports.mjs';

const directory = process.env.ROOM_DIRECTORY || '/var/lib/meridian-rooms';
mkdirSync(directory,{recursive:true,mode:0o700});
const storeCampaignReport = campaignArchive(directory);
const nations = CIV_LIST.map(c => c.id);
const ttl = 30 * 86400000;
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const file = code => join(directory,code + '.json');
const digest = token => createHash('sha256').update(token).digest('hex');
const listings = new Map();
function fail(status,message) { throw Object.assign(new Error(message),{status}); }
function read(code) {
  try {
    if (Date.now() - statSync(file(code)).mtimeMs > ttl) fail(404,'Room expired.');
    return JSON.parse(readFileSync(file(code),'utf8'));
  } catch (e) { if (e.code === 'ENOENT') fail(404,'Room not found. Check the six-character code.'); throw e; }
}
function write(room) {
  writeFileSync(file(room.code) + '.tmp',JSON.stringify(room),{mode:0o600});
  renameSync(file(room.code) + '.tmp',file(room.code));
  cacheListing(room);
}
function cacheListing(room) {
  const entry={updated:statSync(file(room.code)).mtimeMs,seats:room.seats,views:room.seats.map((_,seat)=>summary(room,seat,false))};
  listings.set(room.code,entry);
  return entry;
}
function activeRooms() {
  let count = 0;
  for (const entry of readdirSync(directory)) {
    if (!/^[A-Z2-9]{6}\.json$/.test(entry)) continue;
    const path = join(directory,entry);
    if (Date.now()-statSync(path).mtimeMs > ttl) {unlinkSync(path);listings.delete(entry.slice(0,6));}
    else count++;
  }
  return count;
}
const quotas = new Map();
function limit(key,max) {
  const now = Date.now();
  if (quotas.size >= 2048) {
    for (const [id,q] of quotas) if (q.until <= now) quotas.delete(id);
    if (quotas.size >= 2048 && !quotas.has(key)) fail(429,'Room service is busy. Try again shortly.');
  }
  let q = quotas.get(key);
  if (!q || now >= q.until) quotas.set(key,q={count:0,until:now+60000});
  if (++q.count > max) fail(429,'Too many requests. Try again in a minute.');
}
function summary(room,seat,includeState) {
  const state = room.state;
  const finished=state && (state.winner || isEliminated(state,state.civs[seat]));
  const ready = !!state && (state.activeCivIndex === seat || finished);
  return {code:room.code,seat,nations:room.nations,revision:room.revision,active:state?.activeCivIndex ?? 0,
    turn:state?.turn ?? 1, phase:!state ? 'lobby' : finished ? 'finished' : 'playing',
    ...(ready && includeState ? {state:seatPerspective(state,seat),history:room.journals[seat],recapCount:room.recapCounts?.[seat]} : {})};
}
const server = createServer(async (req,res) => {
  function reply(status, data) {
    res.writeHead(status,{'content-type':'application/json','cache-control':'private, no-store','x-content-type-options':'nosniff'});
    res.end(JSON.stringify(data));
  }
  try {
    const route = /^\/rooms\/v1\/(create|campaign-report|[A-Z2-9]{6})(?:\/(seats|join|start|turn|play))?$/.exec(req.url);
    if (!route) fail(404,'Unknown room request.');
    const [,code,action] = route;
    const report = code === 'campaign-report';
    if (report && action) fail(404,'Unknown request.');
    const post = report || code === 'create' || ['join','start','turn'].includes(action);
    if (req.method !== (post ? 'POST' : 'GET')) fail(405,'Unsupported room request.');
    const token = (req.headers.authorization || '').replace(/^Bearer /,'');
    if (!/^[a-f0-9]{48}$/.test(token)) fail(403,'Return using the browser that claimed this seat.');
    const key = digest(token);
    const ip = req.headers['x-real-ip'] || req.socket.remoteAddress;
    limit(report ? 'report/'+ip : ip,180);
    let body = {};
    if (post) {
      if (req.headers['content-type'] !== 'application/json') fail(415,'Expected JSON.');
      let length = 0;
      const chunks = [];
      for await (const chunk of req) {
        length += chunk.length;
        if (length > (report ? 16 : 96)*1024) fail(413,'Request is too large.');
        chunks.push(chunk);
      }
      try {body=JSON.parse(Buffer.concat(chunks).toString());} catch {fail(400,'Invalid order sheet.');}
      if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400,'Invalid order sheet.');
    }
    if (report) {
      const status = storeCampaignReport(digest('report/'+token),body,() => limit('new-report/'+ip,12));
      return reply(status,{accepted:status === 200});
    }
    if (code === 'create' && !action) {
      if (!nations.includes(body.nation)) fail(400,'Choose a civilization.');
      limit('create/'+ip,6);
      if (activeRooms() >= 96) fail(503,'All campaign tables are occupied. Try again later.');
      let code;
      const files = new Set(readdirSync(directory));
      do {code=Array.from({length:6},()=>alphabet[randomInt(alphabet.length)]).join('');} while (files.has(code+'.json'));
      const room = {code,seats:[key],nations:[body.nation],revision:0,state:null};
      write(room);
      return reply(201,summary(room,0,false));
    }
    if ((!action && !post) || action==='seats') {
      const listing=listings.get(code) ?? cacheListing(read(code));
      const seat=listing.seats.indexOf(key);
      if (Date.now()-listing.updated>ttl) fail(404,'Room expired.');
      if (action==='seats') {
        if (listing.views[0].phase!=='lobby' || listing.seats.length>=6) fail(409,'This room is full or already playing.');
        return reply(200,{code,nations:listing.views[0].nations});
      }
      if (seat<0) fail(403,'This seat belongs to another browser.');
      return reply(200,listing.views[seat]);
    }
    const room = read(code);
    let seat = room.seats.indexOf(key);
    if (action === 'join' && seat < 0) {
      if (room.state || room.seats.length >= 6) fail(409,'This room is full or already playing.');
      if (!nations.includes(body.nation) || room.nations.includes(body.nation))
        fail(400,'This civilization is already seated. Choose another.');
      seat = room.seats.length;
      room.seats.push(key); room.nations.push(body.nation);
      write(room);
    }
    if (seat < 0) fail(403,'This seat belongs to another browser.');
    if (action === 'start') {
      if (seat !== 0 || room.seats.length < 2) fail(403,'The host can start once another player joins.');
      if (!room.state) {
        Object.assign(room,startMatch(randomInt(0x7fffffff),room.nations));
        write(room);
      }
    }
    if (action === 'turn') {
      const receipt=digest(JSON.stringify([body.revision,body.orders]));
      if (room.receipts?.[seat]===receipt) return reply(200,summary(room,seat,false));
      if (!room.state || body.revision !== room.revision || room.state.activeCivIndex !== seat || room.state.winner)
        fail(409,'The table has moved on. Reopen your seat to see the current turn.');
      const orders = ordersSchema.safeParse(body.orders);
      if (!orders.success) fail(400,'Invalid field orders. Reload to review your turn.');
      try {Object.assign(room,submitTurn(room,seat,orders.data));}
      catch {fail(400,'These orders could not be accepted. Reopen the turn and review them.');}
      room.revision++;
      (room.receipts ??= [])[seat]=receipt;
      write(room);
    }
    reply(200,summary(room,seat,action === 'play'));
  } catch (e) {reply(e.status || 500,{error:e.status ? e.message : 'The room could not be saved. Please try again.'});}
});
server.requestTimeout=15000;
server.maxConnections=64;
server.headersTimeout=10000;
server.listen(Number(process.env.ROOM_PORT || 47832),'127.0.0.1');
// Systemd relaunches this unprivileged service after an atomic web deployment.
if (process.env.ROOM_RELEASE) {
  const release = realpathSync(process.env.ROOM_RELEASE);
  setInterval(() => {if (realpathSync(process.env.ROOM_RELEASE) !== release) server.close(() => process.exit(0));},5000).unref();
}
