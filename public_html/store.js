const CompanionSlot = (() => {
  const scope = new URL('api.php',location.href).pathname + ':companion:2';

  function transact(change) {
    return new Promise((resolve,reject) => {
      const open = indexedDB.open('calendar-pending-v1',1);
      open.onupgradeneeded = () => open.result.createObjectStore('requests');
      let blocked = false;
      open.onerror = () => reject(open.error);
      open.onblocked = () => { blocked = true; reject(new Error()); };
      open.onsuccess = () => {
        const db = open.result;
        if (blocked) { db.close(); return; }
        try {
          const tx = db.transaction('requests','readwrite');
          const store = tx.objectStore('requests');
          const query = store.get(scope);
          let value;
          query.onsuccess = () => { value = change(query.result,store); };
          tx.oncomplete = () => resolve(value);
          tx.onabort = () => reject(new Error());
        } catch (error) {
          reject(error);
        } finally {
          db.close();
        }
      };
    }).catch(() => {
      throw new Error('このブラウザでは依頼IDを安全に保持できません。追加は停止しました。入力内容はこの画面に残ります。');
    });
  }

  const read = () => transact(current => current);
  const reserve = entry => transact((current,store) => {
    if (current) return current;
    store.add(entry,scope);
  });
  const retry = entry => transact((current,store) => {
    if (current?.id !== entry.id || current.key !== entry.key) return false;
    store.put({...current,retried:true},scope);
    return true;
  });
  const release = (id,accepted) => transact((current,store) => {
    if (current?.id !== id || (!accepted && current.retried)) return;
    store.delete(scope);
    return current;
  });
  return {read,reserve,retry,release};
})();

const CalendarStore = (() => {
  let csrf = '';
  let companion = null;
  let rejected = null;
  let resolved = null;
  let notify = () => {};

  async function receive(action, data) {
    const marker = window.CalendarOffline?.requestMarker?.();
    let response;
    try {
      response = await fetch(`api.php?action=${action}`, {
        method:data === undefined ? 'GET' : 'POST',
        credentials:'same-origin',
        signal:companion && (data !== undefined || action.startsWith('companion-result&')) ?
          AbortSignal.timeout?.(30000) : action === 'session' ? AbortSignal.timeout?.(10000) : undefined,
        cache:'no-store',
        headers:data === undefined ? {} : {'Content-Type':'application/json','X-CSRF-Token':csrf},
        body:data === undefined ? undefined : JSON.stringify(data)
      });
    } catch {
      throw Object.assign(new Error('サーバーに接続できません。入力内容はこの画面に残っています。通信を確認して再試行してください。'),{network:true});
    }
    if (action !== 'session' && response.status === 401) await window.CalendarOffline?.clear(marker);
    let result;
    try { result = await response.json(); } catch {}
    return {response,result};
  }

  async function send(action, data) {
    const {response,result} = action === 'session' && data === undefined && window.CalendarOffline?.readSession
      ? await window.CalendarOffline.readSession(() => receive('session'))
      : await receive(action,data);
    if (action === 'session' && [401,403].includes(response.status)) await window.CalendarOffline?.clear();
    if (result === undefined) {
      throw Object.assign(new Error('PHPのAPIに接続できません。PHP対応サーバーで起動し、database/README.mdの設置手順をご確認ください。'),{status:response.status,network:response.ok});
    }
    if (response.ok && action === 'session' && typeof result?.authenticated !== 'boolean') {
      throw Object.assign(new Error('ログイン状態を確認できません。'),{network:true});
    }
    if (!response.ok) {
      const error = new Error(result.error || 'サーバー処理に失敗しました。');
      error.status = response.status;
      error.code = result.code;
      if (response.status === 409 && error.code === 'companion_cancelled') error.cancellation = result;
      error.rejected = typeof result.error === 'string' && [400,401,403,409,422].includes(response.status);
      throw error;
    }
    return result;
  }

  async function identify(action, data) {
    const {requestId,preview,...items} = data;
    let payload = items;
    if (action === 'save') payload = {event:{...items.event,id:undefined}};
    if (action === 'todo-save') payload = {...items,id:undefined};
    const scope = action === 'companion-preview' ? 'companion-add' : action;
    const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([scope,payload])));
    const key = Array.from(new Uint8Array(digest),byte => byte.toString(16).padStart(2,'0')).join('');
    const id = requestId || (rejected?.key === key && rejected.username === companion?.username ? rejected.id : crypto.randomUUID());
    return {key,id};
  }

  function identified(action, data, id) {
    if (action === 'save') return {...data,event:{...data.event,id}};
    if (action === 'todo-save') return {...data,id};
    return {...data,requestId:id};
  }

  function sameSession(account) {
    if (!account || companion !== account) throw Object.assign(new Error('専用アカウントで再ログインしてください。'),{status:401});
  }

  async function sendAddition(action, data, account) {
    sameSession(account);
    try { return await send(action,data); }
    catch (error) {
      if (error.status !== 403 || error.code !== 'companion_session_restored') throw error;
      const session = await send('session');
      sameSession(account);
      if (!session.authenticated || session.role !== 'companion' || !session.csrf || session.username !== account.username) {
        throw Object.assign(new Error('専用アカウントで再ログインしてください。'),{status:401});
      }
      csrf = session.csrf;
      return send(action,data);
    }
  }

  function validReceipt(result,id) {
    return result?.saved === true && result.cancelled === undefined && result.requestId === id &&
      ['events','todos','skipped'].every(name => Number.isSafeInteger(result[name]) && result[name] >= 0);
  }

  function unknown(id) {
    return new Error(`保存結果が不明です（依頼ID：${id}）。元の登録結果を確認してください。別の内容は送信していません。`);
  }

  function validCancellation(result,id) {
    return result?.requestId === id && result.saved === false && result.cancelled === true;
  }

  async function finishReceipt(result,id,account) {
    sameSession(account);
    if (!validReceipt(result,id) && !validCancellation(result,id)) throw unknown(id);
    const released = await CompanionSlot.release(id,true);
    sameSession(account);
    if (rejected?.id === id) rejected = null;
    if (released && result.saved) resolved = {...released,username:account.username};
    return {...result,replayed:true};
  }

  async function cancelPending(id) {
    const account = companion;
    sameSession(account);
    const current = await CompanionSlot.read();
    sameSession(account);
    if (!id || current?.id !== id) throw new Error('別の画面で依頼の状態が変わりました。登録結果を確認してください。');
    const result = await send('companion-cancel',{requestId:id});
    return finishReceipt(result,id,account);
  }

  async function checkReceipt(id, account = companion) {
    sameSession(account);
    let result;
    try {
      result = await send('companion-result&requestId=' + encodeURIComponent(id));
    } catch (error) {
      if (error.status === 401 || error.status === 403) throw error;
      throw unknown(id);
    }
    sameSession(account);
    if (result?.saved === false && result.cancelled === undefined && result.requestId === id) return result;
    return finishReceipt(result,id,account);
  }

  async function pending() {
    const account = companion;
    sameSession(account);
    const current = await CompanionSlot.read();
    sameSession(account);
    return current?.id;
  }

  async function addition(action,data) {
    const account = companion;
    const preview = action === 'companion-preview';
    const entry = await identify(action,data);
    sameSession(account);
    if (resolved?.username === account.username) {
      if (resolved.key === entry.key) {
        const receipt = await checkReceipt(resolved.id,account);
        if (!receipt.saved) throw unknown(receipt.requestId);
        resolved = null;
        return receipt;
      }
      if (!window.confirm('元の依頼は登録済みです。入力中の内容を訂正ではなく、別の新規依頼として続けますか？')) {
        throw new Error('新しい内容は送信していません。');
      }
      resolved = null;
    }
    const previous = preview ? await CompanionSlot.read() : await CompanionSlot.reserve(entry);
    sameSession(account);
    if (previous) {
      notify({requestId:previous.id,saved:false});
      const receipt = await checkReceipt(previous.id,account);
      if (receipt.cancelled) {
        notify(receipt,true);
        throw new Error('元の依頼は取消済みです。現在の入力は送信していません。');
      }
      if (receipt.saved) {
        notify(receipt);
        if (entry.key === previous.key) {
          resolved = null;
          return receipt;
        }
        throw new Error('元の依頼は登録済みです。変更後の内容は送信していません。訂正する場合は本人が登録済みの項目を編集してください。');
      }
      if (entry.key !== previous.key) throw unknown(previous.id);
      entry.id = previous.id;
      if (!preview) {
        if (!window.confirm('保存記録はまだ見つかりません。元と同じ内容を同じ依頼IDで再試行しますか？')) throw unknown(entry.id);
        if (!await CompanionSlot.retry(entry)) throw new Error('別の画面で依頼の状態が変わりました。登録結果を確認してください。');
      }
    }
    const body = identified(action,data,entry.id);
    let result;
    try {
      result = await sendAddition(action,body,account);
      sameSession(account);
      if (preview && result.requestId === entry.id && result.preview && Array.isArray(result.entries)) return result;
      if (!validReceipt(result,entry.id)) throw unknown(entry.id);
    } catch (error) {
      if (error.cancellation) {
        if (!validCancellation(error.cancellation,entry.id)) throw unknown(entry.id);
        const receipt = await finishReceipt(error.cancellation,entry.id,account);
        notify(receipt,true);
        throw error;
      }
      if (preview) throw error;
      if (error.rejected) {
        if (!previous) {
          await CompanionSlot.release(entry.id,false);
          rejected = {...entry,username:account.username};
        }
        throw error;
      }
      sameSession(account);
      notify({requestId:entry.id,saved:false});
      const receipt = await checkReceipt(entry.id,account);
      if (receipt.cancelled) {
        notify(receipt,true);
        throw new Error('元の依頼は取消済みです。');
      }
      if (!receipt.saved) throw unknown(entry.id);
      resolved = null;
      notify(receipt);
      return receipt;
    }
    await CompanionSlot.release(entry.id,true);
    sameSession(account);
    rejected = null;
    notify(result,!preview);
    return result;
  }

  async function request(action, data) {
    const single = (action === 'save' || action === 'todo-save') && data?.version === 0;
    if (companion && (single || action === 'companion-preview' || action === 'companion-add')) {
      return addition(action,data);
    }
    if (action === 'login' || action === 'logout') await window.CalendarOffline?.clear();
    const result = await send(action,data);
    if (['session','login','logout'].includes(action)) window.CalendarOffline?.session(result);
    if (result.csrf) csrf = result.csrf;
    if (data !== undefined && (['save','delete','import','todo-save','todo-delete'].includes(action) || (action === 'todo-roll' && result.moved))) window.CalendarOffline?.schedule(true);
    if (['session','login','logout'].includes(action)) {
      companion = result.authenticated && result.role === 'companion' ? {username:result.username} : null;
      if (action === 'logout' || (companion && rejected?.username !== companion.username)) rejected = null;
      if (action === 'logout' || resolved?.username !== companion?.username) resolved = null;
    }
    return result;
  }
  return {
    request,pending,checkReceipt,cancelPending,
    onReceipt(callback) { notify = callback; },
    dismissReceipt() { resolved = null; }
  };
})();
