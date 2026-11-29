import {mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {z} from 'zod';
import {SCENARIOS, CIV_LIST, DIFFICULTIES, GOVERNMENTS_BY_ID, TECHS_BY_ID} from '@meridian/content';
import {WORLD_TYPES, STARTING_FORCES} from '@meridian/sim-core';

const nation = z.enum(CIV_LIST.map(c => c.id));
const count = z.number().int().min(0).max(100000000);
const tech = z.enum(Object.keys(TECHS_BY_ID));
const empire = z.object({nation, era:z.number().int().min(1).max(4), gold:count, cities:count, population:count,
  units:count, culture:count, government:z.enum(Object.keys(GOVERNMENTS_BY_ID)).nullable(), research:tech.nullable(),
  technologies:z.array(tech).max(Object.keys(TECHS_BY_ID).length), modules:count}).strict();
const schema = z.object({
  build:z.string().regex(/^v\d{1,5}\.\d{1,5}\.\d{1,5}(?:\+\d{1,8}\.[a-f0-9]{7})?$/),
  scenario:z.enum(SCENARIOS.map(s=>s.id)).optional(),
  seed:z.number().int().safe(), difficulty:z.enum(Object.keys(DIFFICULTIES)), world:z.enum(WORLD_TYPES).nullable(),
  start:z.enum(STARTING_FORCES).nullable(), width:count.positive(), height:count.positive(), player:nation,
  turn:count.positive(), outcome:z.enum(['playing','eliminated','domination','tech','economic','cultural','scenario']),
  winner:nation.nullable(), civs:z.array(empire).min(1).max(CIV_LIST.length),
  battles:z.object({won:count,lost:count,withdrew:count,shotsHit:count,shotsMissed:count}).strict(),
  discoveries:z.array(z.object({tech,turn:count}).strict()).max(Object.keys(TECHS_BY_ID).length)
}).strict();

export function campaignArchive(root) {
  const directory = join(root,'campaign-reports');
  mkdirSync(directory,{recursive:true,mode:0o700});
  const lifetime = 90 * 86400000;
  function clean() {
    const files = readdirSync(directory).filter(name => /^[a-f0-9]{64}\.json$/.test(name));
    let count = 0;
    for (const name of files) {
      const file = join(directory,name);
      if (Date.now() - statSync(file).mtimeMs >= lifetime) unlinkSync(file);
      else count++;
    }
    return count;
  }
  clean();
  setInterval(clean, 86400000).unref();
  return (key,body,limitNew) => {
    const parsed = schema.safeParse(body);
    if (!parsed.success) return 400;
    const {scenario,seed,difficulty,world,start,width,height,player,...point} = parsed.data;
    const nations = new Set(point.civs.map(c => c.nation));
    if ((point.outcome === 'scenario' && (!scenario || point.winner !== player)) ||
        (scenario && !['playing','eliminated','scenario'].includes(point.outcome)) || nations.size !== point.civs.length || !nations.has(player) || (point.winner && !nations.has(point.winner)) ||
        (point.winner === null) !== ['playing','eliminated'].includes(point.outcome)) return 400;
    const path = join(directory,key+'.json');
    let report;
    try { report = JSON.parse(readFileSync(path,'utf8')); }
    catch (e) {
      if (e.code !== 'ENOENT') throw e;
      limitNew();
      if (clean() >= 1024) return 503;
      report = {schema:1,scenario,seed,difficulty,world,start,width,height,player,firstReceived:new Date().toISOString(),points:[]};
    }
    if (report.seed !== seed || report.player !== player || report.scenario !== scenario) return 400;
    const last = report.points.at(-1);
    // Reopening or rewinding a save must not erase a previously reported outcome.
    if (last && last.outcome !== 'playing' && (point.turn >= last.turn || point.outcome !== 'playing')) return 200;
    if (last && point.turn < last.turn && point.outcome !== 'playing') return 200;
    const index = report.points.findIndex(p => p.turn === point.turn);
    if (index >= 0) report.points[index] = point;
    else report.points.push(point);
    report.points.sort((a,b) => a.turn-b.turn);
    // Bound disk use, keeping the opening and the latest 95 observations.
    if (report.points.length > 96) report.points.splice(1, report.points.length-96);
    report.updated = new Date().toISOString();
    writeFileSync(path+'.tmp',JSON.stringify(report),{mode:0o600});
    renameSync(path+'.tmp',path);
    return 200;
  };
}
