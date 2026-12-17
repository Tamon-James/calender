const {test} = require('node:test');
const assert = require('node:assert/strict');
const C = require('../public_html/calendar-core.js');
const event = overrides => C.normalize({id:'sample', title:'予定', date:'2026-12-01', time:'', note:'', ...overrides});
test('キーボードの月移動で月末・うるう年・範囲端を扱う', () => {
  assert.equal(C.shiftMonth('2026-01-31',1),'2026-02-28');
  assert.equal(C.shiftMonth('2028-01-31',1),'2028-02-29');
  assert.equal(C.shiftMonth('2026-12-09',1),'2027-01-09');
  assert.equal(C.shiftMonth('2027-01-09',-1),'2026-12-09');
  assert.equal(C.shiftMonth('1900-01-01',-1),'1900-01-01');
  assert.equal(C.shiftMonth('2100-12-31',1),'2100-12-31');
  assert.equal(C.shiftDate('2026-12-31',1),'2027-01-01');
  assert.equal(C.shiftDate('2026-12-01',-7),'2026-11-24');
});
test('タイトルなしの色付き予定を保存形式から再読込できる', () => {
  const item = event({title:'',color:'#ef321e',endDate:'2026-12-03'});
  const restored = C.normalize(JSON.parse(JSON.stringify(item)));
  assert.equal(restored.title,'');
  assert.equal(restored.color,'#ef321e');
  assert.equal(C.covers(restored,'2026-12-02'),true);
  assert.throws(() => event({title:null}));
});
test('既存の単日予定を色・URL・終了日のある形式へ移行する', () => {
  const result = event({note:'  メモ\n    続き'});
  assert.equal(result.endDate,'2026-12-01');
  assert.equal(result.color,'#00bdd2');
  assert.deepEqual(result.links,[]);
  assert.equal(result.note,'  メモ\n    続き');
});
test('不正な日付、逆順、危険なURLを拒否する', () => {
  for (const overrides of [{date:'2026-02-29'},{endDate:'2026-11-30'},{time:'17:00',endTime:'09:00'},{links:[{label:'test',url:'javascript:alert(1)'}]},{color:'red'}]) assert.throws(() => event(overrides));
  assert.doesNotThrow(() => event({time:'23:00',endDate:'2026-12-02',endTime:'01:00',links:[{label:'資料',url:'https://example.com'}]}));
  assert.equal(C.validDate('2028-02-29'),true);
});
test('複数日の予定は開始日と終了日を含む', () => {
  const item = event({endDate:'2026-12-04'});
  assert.equal(C.covers(item,'2026-11-30'),false);
  assert.equal(C.covers(item,'2026-12-01'),true);
  assert.equal(C.covers(item,'2026-12-04'),true);
  assert.equal(C.covers(item,'2026-12-05'),false);
});
test('月ごとの必要な週を表示し年またぎも含む', () => {
  const weeks = C.monthWeeks(2026,11);
  assert.equal(weeks[0][0],'2026-11-29');
  assert.equal(weeks.at(-1).at(-1),'2027-01-02');
  assert.equal(weeks.length,5);
  assert.equal(C.monthWeeks(2026,7).length,6);
  assert.equal(C.monthWeeks(2026,1).length,4);
});
test('週と月をまたぐ予定を各週の連続した帯に分割する', () => {
  const item = event({date:'2026-11-30',endDate:'2026-12-08'});
  const weeks = C.monthWeeks(2026,11);
  const first = C.weekLayout([item],weeks[0]).segments[0];
  const second = C.weekLayout([item],weeks[1]).segments[0];
  assert.deepEqual([first.start,first.end],[1,6]);
  assert.deepEqual([second.start,second.end],[0,2]);
});
test('重なる帯は別の行に置き、空いている行を再利用する', () => {
  const dates = C.monthWeeks(2026,11)[0];
  const items = [event({id:'a',date:'2026-11-30',endDate:'2026-12-04'}),event({id:'b'}),event({id:'c',date:'2026-12-02',endDate:'2026-12-02'})];
  const result = C.weekLayout(items,dates);
  assert.equal(result.lanes,2);
  const lanes = Object.fromEntries(result.segments.map(segment => [segment.event.id,segment.lane]));
  assert.notEqual(lanes.a,lanes.b);
  assert.equal(lanes.b,lanes.c);
});
test('多数の予定を省略せずレイアウトする', () => {
  const items = Array.from({length:30},(_,index) => event({id:String(index)}));
  const result = C.weekLayout(items,C.monthWeeks(2026,11)[0]);
  assert.equal(result.segments.length,30);
  assert.equal(result.lanes,30);
});
test('Tab字下げと複数行の逆字下げで内容を保持する', () => {
  assert.deepEqual(C.indentText('abc',1,1),{value:'a  bc',start:3,end:3});
  const indented = C.indentText('a\nb',0,3);
  assert.equal(indented.value,'  a\n  b');
  assert.equal(C.indentText(indented.value,0,indented.value.length,true).value,'a\nb');
  assert.equal(C.indentText('a\nb',0,2).value,'  a\nb');
});
test('色に応じて文字色を切り替える', () => {
  assert.equal(C.foreground('#ffffff'),'#111820');
  assert.equal(C.foreground('#000000'),'#ffffff');
});

test('month picker uses the first day and validates calendar limits', () => {
  assert.equal(C.monthStartKey(1900,1),'1900-01-01');
  assert.equal(C.monthStartKey(2028,2),'2028-02-01');
  assert.equal(C.monthStartKey(2100,12),'2100-12-01');
  for (const pair of [[1899,12],[2101,1],[2026,0],[2026,13],[2026.5,1],[2026,NaN]]) assert.equal(C.monthStartKey(...pair),null);
});
test('month swipe rejects taps, short drags and vertical or diagonal movements', () => {
  assert.equal(C.monthSwipeOffset(-90,8),1);
  assert.equal(C.monthSwipeOffset(90,-8),-1);
  for (const point of [[0,0],[49,0],[3,90],[65,55],[-65,55]]) assert.equal(C.monthSwipeOffset(...point),0);
});

test('日別予定は終日と継続を先に、その日の開始時刻を昇順に並べる', () => {
  const day = '2026-12-17';
  const items = [
    event({id:'late',date:day,endDate:day,time:'16:00',endTime:''}),
    event({id:'same-b',date:day,endDate:day,time:'08:30',endTime:'09:00'}),
    event({id:'continuing',date:'2026-12-16',endDate:day,time:'22:00',endTime:'07:00'}),
    event({id:'same-a',date:day,endDate:day,time:'08:30',endTime:'10:00'}),
    event({id:'untimed',date:day,endDate:day,time:'',endTime:''})
  ];
  assert.deepEqual(items.sort((a,b) => C.compareAgenda(a,b,day)).map(item => item.id),['untimed','continuing','same-a','same-b','late']);
});
