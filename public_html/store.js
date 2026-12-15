const CalendarStore = (() => {
  let csrf = '';
  let companion = false;
  const pending = new Map();
  const prefix = 'calendar-pending:';

  async function send(action, data) {
    let response;
    try {
      response = await fetch(`api.php?action=${action}`, {
        method:data === undefined ? 'GET' : 'POST',
        credentials:'same-origin',
        cache:'no-store',
        headers:data === undefined ? {} : {'Content-Type':'application/json','X-CSRF-Token':csrf},
        body:data === undefined ? undefined : JSON.stringify(data)
      });
    } catch { throw new Error('サーバーに接続できません。入力内容はこの画面に残っています。通信を確認して再試行してください。'); }
    let result;
    try { result = await response.json(); }
    catch { throw new Error('PHPのAPIに接続できません。PHP対応サーバーで起動し、database/README.mdの設置手順をご確認ください。'); }
    if (!response.ok) {
      const error = new Error(result.error || 'サーバー処理に失敗しました。');
      error.status = response.status;
      error.code = result.code;
      throw error;
    }
    return result;
  }

  function remember(key, id) {
    if (id) pending.set(key,id);
    else pending.delete(key);
    try {
      if (id) sessionStorage.setItem(prefix + key,id);
      else sessionStorage.removeItem(prefix + key);
    } catch {}
  }

  function lookup(key) {
    try { return pending.get(key) || sessionStorage.getItem(prefix + key); }
    catch { return pending.get(key); }
  }

  async function identify(action, data) {
    const {requestId,preview,...items} = data;
    let payload = items;
    if (action === 'save') payload = {event:{...items.event,id:undefined}};
    if (action === 'todo-save') payload = {...items,id:undefined};
    const scope = action === 'companion-preview' ? 'companion-add' : action;
    const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([scope,payload])));
    const key = Array.from(new Uint8Array(digest),byte => byte.toString(16).padStart(2,'0')).join('');
    const id = lookup(key) || requestId || crypto.randomUUID();
    if (action === 'save') data = {...data,event:{...data.event,id}};
    else if (action === 'todo-save') data = {...data,id};
    else data = {...data,requestId:id};
    return {data,key,id};
  }

  async function sendAddition(action, data) {
    try { return await send(action,data); }
    catch (error) {
      if (error.status !== 403 || error.code !== 'companion_session_restored') throw error;
      const session = await send('session');
      if (!session.authenticated || session.role !== 'companion' || !session.csrf) {
        throw Object.assign(new Error('専用アカウントで再ログインしてください。'),{status:401});
      }
      csrf = session.csrf;
      return send(action,data);
    }
  }

  async function request(action, data) {
    const single = (action === 'save' || action === 'todo-save') && data?.version === 0;
    const preview = action === 'companion-preview';
    if (companion && (single || preview || action === 'companion-add')) {
      const entry = await identify(action,data);
      if (!preview) remember(entry.key,entry.id);
      try {
        const result = await sendAddition(action,entry.data);
        if (result.saved) remember(entry.key,null);
        return result;
      } catch (error) {
        if (preview || (error.status && error.status < 500)) throw error;
        let result;
        try { result = await send('companion-result&requestId=' + encodeURIComponent(entry.id)); }
        catch (checkError) {
          if (checkError.status === 401) throw checkError;
        }
        if (result?.saved && result.requestId === entry.id) {
          remember(entry.key,null);
          return {...result,replayed:true};
        }
        throw new Error(`保存結果が不明です（依頼ID：${entry.id}）。通信復旧後に同じ内容で再確認してください。自動再送はしていません。`);
      }
    }
    const result = await send(action,data);
    if (result.csrf) csrf = result.csrf;
    if (['session','login','logout'].includes(action)) companion = result.authenticated && result.role === 'companion';
    return result;
  }
  return {request};
})();
