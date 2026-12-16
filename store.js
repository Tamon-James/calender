const CalendarStore = (() => {
  const key = 'calendar-pages-demo-v1';
  function initial() {
    const today = CalendarCore.dateKey(new Date());
    const event = (id,title,offset,endOffset,color,time = '') => ({id,title,date:CalendarCore.shiftDate(today,offset),endDate:CalendarCore.shiftDate(today,endOffset),color,time,endTime:time ? '11:00' : '',note:'自由に編集できます。\nこのデモのデータは、このブラウザーだけに保存されます。',links:[{label:'GitHub',url:'https://github.com/Tamon-James/calender'}],version:1});
    return {revision:1,events:[event('sample-meeting','打ち合わせ',0,0,'#00bdd2','10:00'),event('sample-trip','旅行',2,4,'#31995e'),event('sample-color','',1,1,'#ef568b')],todos:[{id:'sample-todo',date:today,title:'Todoをチェックしてみる',done:false,version:1}]};
  }
  function read() {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw);
    const state = initial();
    write(state);
    return state;
  }
  function write(state) {
    try { localStorage.setItem(key,JSON.stringify(state)); }
    catch { throw new Error('ブラウザーに保存できません。ストレージの空き容量・保存設定をご確認ください。'); }
  }
  function conflict() { const error = new Error('別のタブで変更されました。再読込してください。'); error.status = 409; throw error; }
  async function request(action,data) {
    const [name,query = ''] = action.split('&',2);
    const params = new URLSearchParams(query);
    if (name === 'session') return {authenticated:true,username:'デモ：このブラウザー内に保存',accountRequired:false};
    const state = read();
    if (name === 'events') return params.get('revision') === String(state.revision) ? {unchanged:true,revision:String(state.revision)} : {events:state.events,revision:String(state.revision)};
    if (['todos','todo-carry','todo-roll'].includes(name)) {
      const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo'}).format(new Date());
      const from = state.todoCarryFrom ?? null;
      const pending = from !== null && from < today;
      if (name === 'todos') return {todos:state.todos.filter(item => item.date === params.get('date')),carryEnabled:from !== null,carryPending:pending};
      let moved = 0;
      if (name === 'todo-carry') {
        if (typeof data?.enabled !== 'boolean') throw new Error('持ち越しの設定が不正です。');
        state.todoCarryFrom = data.enabled ? (from ?? today) : null;
      } else if (pending) {
        for (const item of state.todos) {
          if (!item.done && item.date >= from && item.date < today) {
            item.date = today;
            item.version++;
            moved++;
          }
        }
        state.todoCarryFrom = today;
      }
      if (state.todoCarryFrom !== from) write(state);
      return {carryEnabled:state.todoCarryFrom != null,moved};
    }
    if (name === 'import') {
      let added = 0;
      for (const item of data.events) {
        if (!state.events.some(existing => existing.id === item.id)) { state.events.push({...CalendarCore.normalize(item),version:1}); added++; }
      }
      state.revision++;
      write(state);
      return {added,skipped:data.events.length - added};
    }
    if (!['save','delete','todo-save','todo-delete'].includes(name)) throw new Error('この操作はデモでは使用しません。');
    const todo = name.startsWith('todo-');
    const deleting = name.endsWith('delete');
    const list = todo ? state.todos : state.events;
    const item = todo ? data : data.event;
    const id = deleting ? data.id : item.id;
    const index = list.findIndex(entry => entry.id === id);
    if ((index >= 0 && list[index].version !== data.version) || (index < 0 && (data.version !== 0 || deleting))) conflict();
    let saved;
    if (deleting) list.splice(index,1);
    else {
      saved = {...(todo ? item : CalendarCore.normalize(item)),version:data.version + 1};
      if (index >= 0) list[index] = saved; else list.push(saved);
    }
    state.revision++;
    write(state);
    return todo || deleting ? {ok:true} : {event:saved};
  }
  function reset() { write(initial()); location.reload(); }
  return {request,reset};
})();
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('demo-reset').addEventListener('click', () => {
    if (confirm('このブラウザーのデモ予定・Todoをサンプル状態へ戻しますか？')) CalendarStore.reset();
  });
});
