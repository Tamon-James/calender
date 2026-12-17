window.CalendarOffline = (() => {
  const get = id => document.getElementById(id);
  const offline = Boolean(get('offline-page'));
  const scope = new URL('api.php',location.href).pathname;
  let available = false;
  let channel;
  try {
    available = Boolean(isSecureContext && navigator.serviceWorker && window.indexedDB && crypto.randomUUID);
    if (window.BroadcastChannel) channel = new BroadcastChannel('calendar-offline:' + scope);
  } catch {}
  const validDay = /^\d{4}-\d{2}-\d{2}$/;
  const syncJst = new Intl.DateTimeFormat('ja-JP',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Tokyo'});
  const dayJst = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0,10);
  let owner = null;
  let enabled = false;
  let preview = !offline;
  let current = 0;
  let observedId;
  const requestMarker = () => ({version:current,id:observedId});
  let timer;
  let saving = false;
  let pending = false;

  function transact(change,mode = 'readwrite') {
    return new Promise((resolve,reject) => {
      const open = indexedDB.open('calendar-offline-v1',1);
      open.onupgradeneeded = () => open.result.createObjectStore('copies');
      open.onerror = () => reject(open.error);
      let blocked = false;
      open.onblocked = () => { blocked = true; reject(new Error()); };
      open.onsuccess = () => {
        const db = open.result;
        try {
          if (blocked) return;
          const tx = db.transaction('copies',mode);
          const store = tx.objectStore('copies');
          const request = store.get(scope);
          let value;
          request.onsuccess = () => { value = change(request.result,store); };
          tx.oncomplete = () => resolve(value);
          tx.onabort = () => reject(tx.error);
        } catch (error) { reject(error); }
        finally { db.close(); }
      };
    });
  }

  function snapshot() {
    return transact(row => row?.data || null,'readonly').catch(() => null);
  }

  function hidePreview() {
    preview = false;
    if (!offline) {
      get('offline-preview').hidden = true;
      get('offline-events').replaceChildren();
      get('offline-todos').replaceChildren();
    }
  }

  function render(saved) {
    if (offline && window.CalendarOfflineMonth) return window.CalendarOfflineMonth(saved,saved && syncJst.format(saved.savedAt));
    const field = get('offline-date');
    const today = dayJst();
    const events = get('offline-events');
    const todos = get('offline-todos');
    events.replaceChildren();
    todos.replaceChildren();
    if (offline) get('offline-date-label').hidden = !saved;
    else get('offline-preview').hidden = !preview || !saved;
    get('offline-coverage').textContent = '';
    if (!saved) {
      get('offline-info').textContent = 'オフラインで表示できる保存データがありません。接続後、設定から同期してください。';
      return;
    }
    get('offline-info').textContent = (offline ? 'オフライン閲覧中です。' : '保存済みの一覧を表示中です。') + '最終同期：' + syncJst.format(saved.savedAt) + '（日本時間）。';
    const outside = day => day < saved.start || day > saved.end;
    get('offline-coverage').textContent = '保存範囲：' + saved.start + ' ～ ' + saved.end + (outside(today) ? '。今日は保存範囲外のため未同期です。' : '。');
    if (field) {
      field.min = saved.start;
      field.max = saved.end;
      if (!field.value) field.value = today;
    }
    const date = field?.value || today;
    if (outside(date)) {
      events.append('選択した日付は未同期です。');
      todos.append('選択した日付は未同期です。');
      return;
    }
    const fill = (list,values) => {
      for (const value of values.length ? values : ['この日の項目なし']) {
        const item = document.createElement('li');
        item.textContent = value;
        list.append(item);
      }
    };
    fill(events,saved.events.filter(e => e.date <= date && e.endDate >= date).map(e => {
      const start = e.date === date ? e.time : e.date + ' ' + e.time;
      const end = e.endDate === date ? e.endTime : e.endDate + ' ' + e.endTime;
      return [start.trim() + (end.trim() ? '～' + end.trim() : ''),e.title || '（タイトルなし）'].filter(Boolean).join(' ');
    }));
    fill(todos,saved.todos.filter(t => t.date === date).map(t => (t.done ? '完了：' : '未完了：') + t.title));
  }

  async function update(message = '') {
    if (!available && !offline) return;
    const version = current;
    const row = await transact(row => row,'readonly').catch(() => null);
    if (version !== current) return;
    const saved = row?.data;
    observedId = row?.id;
    enabled = Boolean(owner && row?.username === owner);
    if (offline || preview) render(saved);
    get('offline-delete').hidden = offline ? !row : !enabled;
    if (offline) return;
    get('offline-save').textContent = enabled ? '今すぐ同期' : 'オフライン閲覧を有効にして同期';
    get('offline-status').textContent = message + (saved && enabled ? '最終同期：' + syncJst.format(saved.savedAt) + '（日本時間）' : '');
  }

  async function clear(marker) {
    if (available && marker) {
      const savedId = await transact(row => row?.id,'readonly').catch(() => null);
      if (savedId && (marker.version !== current || savedId !== marker.id)) {
        hidePreview();
        try { await verifyOwner(); } catch {}
        return;
      }
    }
    current++;
    observedId = undefined;
    enabled = pending = false;
    clearTimeout(timer);
    timer = undefined;
    render(null);
    try {
      await transact((row,store) => { store.delete(scope); });
      channel?.postMessage('cleared');
      await update('保存をオフにし、端末の一覧を削除しました。');
    } catch {
      get(offline ? 'offline-info' : 'offline-status').textContent = '一覧の削除を確認できません。ブラウザーのサイトデータを削除してください。';
    }
  }

  async function readSession(read) {
    if (!available) return read();
    const checkpoint = () => transact(row => row && {id:row.id,username:row.username},'readonly').catch(() => null);
    for (let attempt = 0; attempt < 2; attempt++) {
      const version = current;
      const previous = checkpoint();
      const reply = await read();
      if (!reply.response.ok && ![401,403].includes(reply.response.status)) return reply;
      const [before,after] = await Promise.all([previous,checkpoint()]);
      const identity = reply.response.ok && reply.result;
      if (!after && !identity?.authenticated) return reply;
      const sameOwner = identity?.authenticated && identity.role === 'owner' && before?.username === identity.username && after?.username === identity.username;
      if (version === current && (before?.id === after?.id || sameOwner)) return reply;
      hidePreview();
    }
    throw new Error('別のタブでログイン状態が変わりました。画面を開き直してください。');
  }

  async function verifyOwner() {
    const {response,result:identity} = await readSession(async () => {
      const response = await fetch('api.php?action=session',{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout?.(10000)});
      return {response,result:response.ok ? await response.json() : null};
    });
    if (response.status === 401 || response.status === 403) { await clear(); return false; }
    if (!response.ok || typeof identity?.authenticated !== 'boolean') return false;
    const savedOwner = await transact(row => row?.username,'readonly');
    if (!identity.authenticated || identity.role !== 'owner' || savedOwner !== identity.username) await clear();
    return true;
  }

  async function session(data) {
    owner = data.authenticated && data.role === 'owner' ? data.username : null;
    get('offline-controls').hidden = !owner || !available;
    if (!owner) {
      hidePreview();
      await clear();
      return;
    }
    const row = await transact(row => row,'readonly').catch(() => null);
    if (row && row.username !== owner) { await clear(); return; }
    await update();
    if (enabled) schedule();
  }

  function schedule(changed = false) {
    if (!owner || !available || !navigator.onLine) return;
    if (saving) { pending ||= changed; return; }
    if (timer) return;
    timer = setTimeout(() => { timer = undefined; save(false); },100);
  }

  async function prepareShell() {
    const workers = navigator.serviceWorker;
    let timeout,check,port,activating;
    const limit = new Promise((_,reject) => { timeout = setTimeout(reject,15000); });
    try {
      const registered = await Promise.race([workers.register('offline-worker.js'),limit]);
      if (registered.scope !== new URL('./',location.href).href) throw new Error();
      const ready = new Promise(resolve => {
        check = () => {
          const worker = registered.active;
          activating?.removeEventListener('statechange',check);
          if (!worker) return;
          if (worker.state === 'activating') {
            activating = worker;
            worker.addEventListener('statechange',check,{once:true});
            return;
          }
          if (worker.state !== 'activated') return;
          port?.close();
          const channel = new MessageChannel();
          port = channel.port1;
          port.onmessage = event => { if (event.data === 'month-v2') resolve(); };
          worker.postMessage('calendar-month-ready',[channel.port2]);
        };
        workers.addEventListener('controllerchange',check);
        check();
      });
      await Promise.race([ready,limit]);
    } finally {
      clearTimeout(timeout);
      activating?.removeEventListener('statechange',check);
      if (check) workers.removeEventListener('controllerchange',check);
      port?.close();
    }
  }

  function sanitized(data,prior) {
    if (data.username !== owner || !Number.isSafeInteger(data.savedAt) || !/^[a-f0-9]{64}$/.test(data.version)) throw new Error();
    if (data.unchanged && prior?.version === data.version) return {...prior,savedAt:data.savedAt};
    const {savedAt,version,start,end} = data;
    if (!validDay.test(start) || !validDay.test(end) || start > end) throw new Error();
    const events = data.events.map(({title,date,endDate,time,endTime}) => {
      if (typeof title !== 'string' || !validDay.test(date) || !validDay.test(endDate) || typeof time !== 'string' || typeof endTime !== 'string') throw new Error();
      return {title,date,endDate,time,endTime};
    });
    const todos = data.todos.map(({title,date,done}) => {
      if (typeof title !== 'string' || !validDay.test(date) || ![0,1,'0','1'].includes(done)) throw new Error();
      return {title,date,done:Boolean(Number(done))};
    });
    return {savedAt,version,start,end,events,todos};
  }

  async function save(manual) {
    if (!owner || saving) return;
    saving = true;
    const initial = current;
    const button = get('offline-save');
    button.disabled = true;
    try {
      const entry = await transact((row,store) => {
        if (initial !== current || (!manual && row?.username !== owner)) return;
        const next = {username:owner,id:crypto.randomUUID(),data:row?.username === owner ? row.data : null};
        store.put(next,scope);
        return next;
      });
      if (!entry || initial !== current) return;
      observedId = entry.id;
      enabled = true;
      get('offline-delete').hidden = false;
      get('offline-status').textContent = '同期中です。';
      await prepareShell();
      if (initial !== current) return;
      const headers = entry.data ? {'X-Calendar-Snapshot':entry.data.version} : {};
      const response = await fetch('api.php?action=offline-snapshot',{
        credentials:'same-origin',cache:'no-store',redirect:'error',headers,signal:AbortSignal.timeout?.(15000)
      });
      if (initial !== current) return;
      if (response.status === 401 || response.status === 403) { await clear({version:initial,id:entry.id}); return; }
      if (!response.ok) throw new Error();
      const body = await response.json();
      if (typeof body?.username !== 'string') throw new Error();
      if (body.username !== owner) { await clear({version:initial,id:entry.id}); return; }
      const data = sanitized(body,entry.data);
      const stored = await transact((row,store) => {
        if (initial !== current || entry.id !== row?.id || pending) return false;
        store.put({...entry,data},scope);
        return true;
      });
      if (stored) channel?.postMessage('updated');
      await update(stored ? 'この端末に保存しました。' : '');
    } catch {
      if (initial === current) await update('同期できませんでした。通信や端末の空き容量をご確認ください。');
    } finally {
      button.disabled = false;
      saving = false;
      if (pending) { pending = false; schedule(true); }
    }
  }

  if (channel) channel.onmessage = event => {
    if (event.data === 'cleared') { current++; enabled = pending = false; render(null); }
    update();
  };
  get('offline-delete').addEventListener('click',() => {
    if (!offline || confirm('この端末の保存一覧を削除しますか？ サーバーの予定とTodoは削除されません。')) clear();
  });
  if (offline) {
    let checking = false;
    async function reconnect(open = true) {
      if (checking || !navigator.onLine || document.hidden) return;
      checking = true;
      try {
        if (await verifyOwner() && open) location.replace('./');
      } catch {}
      finally { checking = false; }
    }
    get('offline-date')?.addEventListener('change',() => update());
    window.addEventListener('online',() => reconnect());
    document.addEventListener('visibilitychange',() => { if (!document.hidden) { update(); reconnect(); } });
    window.addEventListener('pageshow',event => { if (event.persisted) { update(); reconnect(); } });
    update();
    reconnect(false);
  } else {
    get('offline-save').addEventListener('click',() => save(true));
    window.addEventListener('offline',() => {
      if (enabled && confirm('接続が切れました。保存した閲覧専用画面を開きますか？編集中の内容は失われます。')) location.assign('offline.html');
    });
    update();
  }
  return {snapshot,session,readSession,requestMarker,clear,schedule,hidePreview,enabled:() => enabled};
})();
