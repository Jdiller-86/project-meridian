// Run against an isolated room service. Each case creates a private campaign.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
const origin=process.argv[2] || 'http://127.0.0.1:47833';
const civs=['rome','greece','egypt','america','england','mongolia'];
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
  const timings=[];
  for (let revision=0;revision<count*4;revision++) {
    const seat=revision%count;
    const play=await call(code+'/play',seat);
    assert.equal(play.state.civs.find(c=>c.isHuman)?.templateId,civs[seat]);
    assert.equal(play.turn,1+Math.floor(revision/count));
    const city=Object.values(play.state.cities).find(c=>c.ownerCivId===play.state.civs[seat].id);
    const orders=[{type:'SET_CITY_FOCUS',cityId:city.id,focus:'production'}];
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
