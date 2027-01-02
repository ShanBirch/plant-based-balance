import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {buildTweedSouthSlots,buildAvailableDates} from '../netlify/functions/balance-booking.mts';

const hours=Object.fromEntries([0,1,2,3,4,5,6].map(d=>[d,[{start:'07:00',end:'19:00'}]]));
test('Opening week includes two separate intro dates, excludes weekends and Monday busy time including buffer',()=>{
 const slots=buildTweedSouthSlots([{start:'2027-01-04T07:30Z',end:'2027-01-04T08:00Z'}],24,new Date('2027-01-02T03:00Z'),hours);
 const dates=[...new Set(slots.map(s=>new Date(s.start).toLocaleDateString('sv-SE',{timeZone:'Australia/Sydney'})))];
 assert.deepEqual(dates,[4,5,6,7,8].map(i=>'2027-01-0'+i));
 assert(!slots.some(s=>Date.parse(s.start)<Date.parse('2027-01-04T08:00Z') && Date.parse(s.end)+900000>Date.parse('2027-01-04T07:30Z')));
});
test('Seven rolling days include the final available hour but never extend for unavailable dates',()=>{
 for(const now of [new Date('2027-01-05T02:00Z'),new Date('2027-06-08T02:00Z')]){
  const until=now.getTime()+604800000;
  const local=buildTweedSouthSlots([],24,now,hours);
  assert.equal(Date.parse(local.at(-1).end)+900000,until);
  const remote=buildAvailableDates({duration_minutes:60,minimum_notice_hours:24,weekly_hours:hours},[],now);
  assert.equal(Date.parse(remote.at(-1).slots.at(-1).end),until);
  assert(remote.every(d=>!['Sat','Sun'].includes(new Date(d.date).toUTCString().slice(0,3))));
 }
});
test('Hold timer uses server time, survives refresh, disappears on confirmation and stops at expiry',async()=>{
 const source=readFileSync('coaching-agreement.js','utf8');
 const code=source.slice(source.indexOf(' const holdKey='),source.indexOf(' function handoff('))+';trackHold(id);';
 let now=5000,until=now+2100000,interval,poll,saved,requests=0;
 const note={style:{},setAttribute(){},remove(){this.removed=true}};
 const els={pay:{hidden:false},qr:{before(){note.isConnected=true},replaceChildren(){}},same:{}};
 const ctx={id:'fixture',location:{search:'?tier=zoom'},sessionStorage:{setItem(k,v){saved=v},removeItem(){saved=null}},
  document:{createElement:()=>note},$:k=>els[k],endpoint:'/',message:()=>{},Date:{now:()=>now},
  setInterval:f=>{interval=f},clearInterval:()=>{},setTimeout:f=>{poll=f},clearTimeout:()=>{},
  fetch:async()=>{requests++;return {ok:true,json:async()=>({now,until})}}};
 const load=async id=>{vm.runInNewContext(code,{...ctx,id});await new Promise(resolve=>setImmediate(resolve))};
 await load(null);assert.equal(requests,0);
 await load('fixture');assert.match(note.textContent,/35:00/);
 now+=120000;await load(JSON.parse(saved).id);assert.match(note.textContent,/33:00/);
 now=until;interval();assert.match(note.textContent,/hold ended/);assert(els.same.hidden);assert.equal(saved,null);
 until=now+20000;await load('fixture');until=null;await poll();assert(note.removed);assert(els.pay.hidden);
});

