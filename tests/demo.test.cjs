const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const CalendarCore = require('../public_html/calendar-core.js');
test('DB不要デモ：サンプル、予定CRUD、Todo、再読込、競合、保存失敗',async () => {
  const data = new Map();
  let fail = false;
  const localStorage = {getItem:key => data.get(key) || null,setItem:(key,value) => { if (fail) throw Error('quota'); data.set(key,value); }};
  const create = () => runInNewContext(readFileSync(require.resolve('../demo/store.js'),'utf8')+'\nCalendarStore',{CalendarCore,localStorage,URLSearchParams,document:{addEventListener(){}},location:{reload(){}}});
  const store = create();
  assert.equal((await store.request('session')).authenticated,true);
  const seeded = await store.request('events');
  assert.equal(seeded.events.length,3);
  assert.equal((await store.request('events&revision='+seeded.revision)).unchanged,true);
  const item = {...seeded.events[0],id:'created',title:'テスト'};
  assert.equal((await store.request('save',{event:item,version:0})).event.version,1);
  assert.equal((await create().request('events')).events.length,4);
  await store.request('save',{event:{...item,title:'更新'},version:1});
  await assert.rejects(store.request('save',{event:item,version:1}),error => error.status === 409);
  await store.request('delete',{id:item.id,version:2});
  const todo = {id:'new-todo',title:'Todo',date:'2026-12-01',done:false,version:0};
  await store.request('todo-save',todo);
  await store.request('todo-save',{...todo,done:true,version:1});
  assert.equal((await create().request('todos&date=2026-12-01')).todos.find(item=>item.id===todo.id).done,true);
  await store.request('todo-delete',{id:todo.id,version:2});
  assert.equal((await store.request('todos&date=2026-12-01')).todos.some(item=>item.id===todo.id),false);
  fail = true;
  await assert.rejects(store.request('save',{event:item,version:0}),/保存できません/);
  assert.equal((await create().request('events')).events.length,3);
});

test('持ち越し：初期オフ、日本時間、数日の空き、再読込、完了・過去・未来の除外、再設定',async () => {
  let now = '2026-12-31T14:59:59Z';
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } }
  let raw;
  const localStorage = {getItem:() => raw,setItem:(_,value) => { raw = value; }};
  const store = runInNewContext(readFileSync(require.resolve('../demo/store.js'),'utf8')+'\nCalendarStore',{CalendarCore,localStorage,Date:Clock,URLSearchParams,document:{addEventListener(){}}});
  const request = store.request;
  const list = date => request('todos&date='+date);
  const roll = () => request('todo-roll',{});
  const set = enabled => request('todo-carry',{enabled});
  const add = (id,date,done=false) => request('todo-save',{id,title:id,date,done,version:0});
  assert.equal((await list('2026-12-31')).carryEnabled,false);
  await add('past','2026-12-30');
  await add('active','2026-12-31');
  await add('closed','2026-12-31',true);
  await add('next','2027-01-01');
  await add('future','2027-01-12');
  assert.equal((await roll()).moved,0);
  await set(true);
  assert.equal((await roll()).moved,0);
  now = '2026-12-31T15:00:00Z';
  assert.equal((await list('2027-01-01')).carryPending,true);
  await set(true);
  await roll();
  const moved = (await list('2027-01-01')).todos.find(t => t.id === 'active');
  assert.equal(moved.version,2);
  assert.equal((await roll()).moved,0);
  assert.equal((await list('2026-12-30')).todos[0].id,'past');
  assert.equal((await list('2026-12-31')).todos[0].id,'closed');
  now = '2027-01-05T00:00:00Z';
  await roll();
  const current = (await list('2027-01-05')).todos;
  assert.equal(current.filter(t => t.id === 'active').length,1);
  assert.equal(current.find(t => t.id === 'active').version,3);
  assert.equal(current.find(t => t.id === 'next').version,2);
  assert.equal((await list('2027-01-12')).todos[0].id,'future');
  await set(false);
  now = '2027-01-06T00:00:00Z';
  assert.equal((await roll()).moved,0);
  await set(true);
  assert.equal((await roll()).moved,0);
  assert.equal((await list('2027-01-06')).todos.length,0);
});

test('予定名は紫のバイト予定でも入力した文字のまま保存する',async () => {
  const data = new Map();
  const localStorage = {getItem:key => data.get(key) || null,setItem:(key,value) => data.set(key,value)};
  const store = runInNewContext(readFileSync(require.resolve('../demo/store.js'),'utf8')+'\nCalendarStore',{CalendarCore,localStorage,URLSearchParams,document:{addEventListener(){}},location:{reload(){}}});
  for (const [i,title] of ['バイト 早','早','遅',''].entries()) {
    const id = 'purple-'+i;
    const result = await store.request('save',{version:0,event:{id,title,date:'2027-01-10',endDate:'2027-01-10',time:'09:15',endTime:'18:45',color:'#9333ea',note:'',links:[]}});
    assert.equal(result.event.title,title);
    assert.equal(result.event.color,'#9333ea');
    assert.equal((await store.request('events')).events.find(item=>item.id===id).title,title);
  }
});
