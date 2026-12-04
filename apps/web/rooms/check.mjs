// Run against an isolated room service. Each case creates a private campaign.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
const origin=process.argv[2] || 'http://127.0.0.1:47833';
const civs=['rome','greece','egypt','america','england','mongolia'];
const reportToken=randomBytes(24).toString('hex');
const reportUrl=origin+'/rooms/v1/campaign-report';
const sendReport=(body,token=reportToken)=>fetch(reportUrl,{method:'POST',headers:{authorization:'Bearer '+token,
  'content-type':'application/json'},body:JSON.stringify(body)});
const empire={nation:'rome',era:1,gold:20,cities:1,population:2,units:3,culture:0,government:null,
  research:null,technologies:[],modules:0};
const report={build:'v1.50.4',seed:123,difficulty:'Prince',world:'Frontier',start:'Established',
  width:36,height:36,player:'rome',turn:1,outcome:'playing',winner:null,civs:[empire],discoveries:[],
  battles:{won:0,lost:0,withdrew:0,shotsHit:0,shotsMissed:0}};
assert.equal((await fetch(reportUrl)).status,405);
assert.equal((await sendReport({...report,notes:'unexpected field'})).status,400);
assert.equal((await sendReport(report)).status,200);
assert.equal((await sendReport({...report,turn:10,outcome:'economic',winner:'rome'})).status,200);
assert.equal((await sendReport({...report,turn:5})).status,200);
assert.equal((await sendReport({...report,turn:10})).status,200);
if (process.argv[3]) {
  const id=createHash('sha256').update('report/'+reportToken).digest('hex');
  const archive=JSON.parse(readFileSync(join(process.argv[3],'campaign-reports',id+'.json'),'utf8'));
  assert.deepEqual(archive.points.map(p=>[p.turn,p.outcome]),[[1,'playing'],[5,'playing'],[10,'economic']]);
}
const scenarioToken=randomBytes(24).toString('hex');
assert.equal((await sendReport({...report,scenario:'standards'},scenarioToken)).status,200);
assert.equal((await sendReport({...report,scenario:'standards',turn:8,outcome:'scenario',winner:'rome'},scenarioToken)).status,200);
assert.equal((await sendReport({...report,scenario:'unknown'},scenarioToken)).status,400);
for (const count of [2,6]) {
  const tokens=Array.from({length:count},()=>randomBytes(24).toString('hex'));
  async function call(path,seat,body,expected=200) {
    const response=await fetch(origin+'/rooms/v1/'+path,{method:body?'POST':'GET',
      headers:{authorization:'Bearer '+tokens[seat],'content-type':'application/json'},body:body&&JSON.stringify(body)});
    const data=await response.json();
    assert.equal(response.status,expected,JSON.stringify(data.error));
    return data;
  }
  const {code}=await call('create',0,{nation:civs[0]},201);
  for (let seat=1;seat<count;seat++) await call(code+'/join',seat,{nation:civs[seat]});
  await call(code+'/start',1,{},403);
  await call(code+'/start',0,{});
  assert.equal((await call(code+'/play',1)).state,undefined);
  if (count === 2 && process.argv[3]) {
    // Seed only this harness's new, isolated room one discovery before a handoff.
    const path = join(process.argv[3],code+'.json');
    const room = JSON.parse(readFileSync(path,'utf8')), player = room.state.civs[0];
    const techs = JSON.parse(readFileSync(new URL('../../../packages/content/data/techs.json',import.meta.url),'utf8'));
    player.unlockedTechs.push('code_of_laws');
    player.activeTechId = 'currency';
    player.techProgress = techs.find(tech => tech.id === 'currency').cost - 1;
    writeFileSync(path,JSON.stringify(room));
  }
  const timings=[];
  for (let revision=0;revision<count*4;revision++) {
    const seat=revision%count;
    const play=await call(code+'/play',seat);
    assert.equal(play.state.civs.find(c=>c.isHuman)?.templateId,civs[seat]);
    assert.equal(play.turn,1+Math.floor(revision/count));
    const civ=play.state.civs[seat];
    const city=Object.values(play.state.cities).find(c=>c.ownerCivId===civ.id);
    const orders=[];
    if (revision<count) {
      assert.equal(city,undefined);
      const units=Object.values(play.state.units).filter(u=>u.ownerCivId===civ.id);
      assert.deepEqual(units.map(u=>u.typeId).sort(),['settler','warrior']);
      orders.push({type:'FOUND_CITY',settlerId:units.find(u=>u.typeId==='settler').id});
    } else {
      orders.push({type:'SET_CITY_FOCUS',cityId:city.id,focus:'production'});
    }
    if (count === 2 && process.argv[3]) {
      const ack = {type:'ACKNOWLEDGE_ERA',civId:'civ_rome',techId:'currency'};
      if (revision === 1) await call(code+'/turn',seat,{revision,orders:[ack]},400);
      if (revision === 2) {
        assert.equal(play.state.civs[0].pendingEraTech,'currency');
        orders.push(ack);
      }
      if (revision === 4) assert.equal(play.state.civs[0].pendingEraTech,undefined);
    }
    const start=performance.now();
    const end=await call(code+'/turn',seat,{revision,orders});
    if (seat===count-1) timings.push(Math.round(performance.now()-start));
    assert.equal(end.revision,revision+1);
    if (!revision) {
      assert.equal((await call(code+'/turn',seat,{revision,orders})).revision,revision+1);
      await call(code+'/turn',seat,{revision,orders:[]},409);
    }
  }
  console.log(JSON.stringify({humans:count,ai:6-count,roundHandoffsMs:timings}));
}
