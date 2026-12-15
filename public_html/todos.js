window.CalendarTodos = (() => {
  let date = '';
  let sequence = 0;
  let busy = false;
  let items = [];
  const drafts = new Map();
  const input = $('todo-input');
  const list = $('todo-list');
  const message = $('todo-error');
  const carry = $('todo-carry');
  const carrySettings = $('todo-carry-settings');
  const carryStatus = $('todo-carry-status');
  carry.addEventListener('change', async () => {
    if (!authenticated || companionRole || carry.disabled) return;
    const enabled = carry.checked;
    carry.disabled = true;
    carryStatus.textContent = '保存中…';
    try {
      const result = await CalendarStore.request('todo-carry',{enabled});
      carry.checked = result.carryEnabled;
      carryStatus.textContent = result.carryEnabled ? '持ち越しをオンにしました。' : '持ち越しをオフにしました。移動済みのTodoはそのままです。';
    } catch (error) {
      carry.checked = !enabled;
      carryStatus.textContent = error.message;
      await handleAuthError(error);
    } finally { carry.disabled = false; }
  });
  input.addEventListener('input', () => drafts.set(date,input.value));
  function paint() {
    list.replaceChildren();
    if (!items.length) list.append(element('p','empty','Todoなし'));
    for (const item of items) {
      const row = element('div',`todo-row${item.done ? ' done' : ''}`);
      const label = element('label');
      const check = element('input');
      check.type = 'checkbox';
      check.checked = item.done;
      check.disabled = busy || companionRole;
      check.addEventListener('change', () => save({...item,done:check.checked},false,item.id));
      const remove = element('button','','×');
      remove.type = 'button';
      remove.hidden = companionRole;
      remove.disabled = busy;
      remove.setAttribute('aria-label',`${item.title}を削除`);
      remove.addEventListener('click', () => {
        if (confirm(`「${item.title}」を削除しますか？`)) save(item,true);
      });
      row.dataset.todoId = item.id;
      label.append(check,element('span','',item.title + (Number(item.creatorId) === 2 ? '（ちょうちん）' : '')));
      row.append(label,remove);
      list.append(row);
    }
  }
  async function load(nextDate) {
    const changed = nextDate !== date;
    date = nextDate;
    if (changed) { input.value = drafts.get(date) || ''; items = []; paint(); }
    const request = ++sequence;
    if (!authenticated || companionRole) {
      carrySettings.hidden = true;
      carryStatus.textContent = '';
      carry.checked = false;
    }
    if (!authenticated) { items = []; paint(); return; }
    if (busy) return;
    message.textContent = '読込中…';
    try {
      const action = 'todos&date=' + encodeURIComponent(date);
      let result = await CalendarStore.request(action);
      if (request !== sequence || !authenticated) return;
      if (!companionRole && !carry.disabled) {
        carrySettings.hidden = typeof result.carryEnabled !== 'boolean';
        carry.checked = !!result.carryEnabled;
      }
      if (!companionRole && result.carryPending) {
        await CalendarStore.request('todo-roll',{});
        if (request !== sequence || !authenticated) return;
        result = await CalendarStore.request(action);
        if (request !== sequence || !authenticated) return;
      }
      items = result.todos;
      paint();
      message.textContent = '';
    } catch (error) {
      if (request === sequence) message.textContent = error.message;
      await handleAuthError(error);
    }
  }
  async function save(item,deleting = false,focusId = null) {
    if (busy || !authenticated) return;
    busy = true;
    ++sequence;
    $('todo-form').inert = true;
    paint();
    message.textContent = '保存中…';
    let errorMessage = '';
    let success = false;
    try {
      await CalendarStore.request(deleting ? 'todo-delete' : 'todo-save',item);
      success = true;
      if (item.version === 0 && drafts.get(item.date) === item.title) {
        drafts.delete(item.date);
        if (date === item.date) input.value = '';
      }
    } catch (error) { errorMessage = error.message; }
    finally {
      busy = false;
      $('todo-form').inert = false;
      await load(date);
      if (errorMessage) message.textContent = errorMessage;
      if (date === item.date) {
        const row = [...list.children].find(node => node.dataset.todoId === focusId);
        if (row) row.querySelector('input').focus({preventScroll:true});
        else if (success || item.version === 0) input.focus({preventScroll:true});
      }
    }
  }
  $('todo-form').addEventListener('submit', event => {
    event.preventDefault();
    if (!input.value.trim()) return;
    drafts.set(date,input.value);
    save({id:crypto.randomUUID(),date,title:input.value,done:false,version:0});
  });
  load(selected);
  function clearDrafts() {
    ++sequence;
    drafts.clear();
    input.value = '';
    items = [];
    message.textContent = '';
    carrySettings.hidden = true;
    carryStatus.textContent = '';
    carry.checked = false;
    paint();
  }
  return {load,clearDrafts};
})();
