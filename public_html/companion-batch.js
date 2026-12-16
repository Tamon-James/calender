window.CompanionBatch = (() => {
  const dialog = $('batch-dialog');
  const input = $('batch-json');
  const preview = $('batch-preview');
  const confirm = $('batch-confirm');
  const message = $('batch-message');
  const list = $('batch-entries');
  let staged = null;
  let busy = false;
  const pendingBox = $('pending-save');
  const pendingText = $('pending-text');
  const pendingCheck = $('pending-check');
  const cancelButtons = [$('pending-cancel'),$('batch-cancel')];
  const pendingClose = $('pending-close');
  const idField = $('batch-id');
  let pendingId = '';
  let generation = 0;
  let checking = false;

  function receiptText(result) {
    if (result.cancelled) return `取消済み（依頼ID：${result.requestId}）。この依頼は登録されません。新しい依頼を追加できます。`;
    return `登録済み：予定${result.events}件・Todo${result.todos}件（保存時点）。重複候補${result.skipped}件は除外しました。`;
  }

  function showReceipt(result,onlyIfPending = false) {
    if (!authenticated || !companionRole || (onlyIfPending && result.requestId !== pendingId)) return;
    generation++;
    const finished = result.saved || result.cancelled === true;
    pendingId = finished ? '' : result.requestId;
    pendingText.textContent = finished ? receiptText(result) :
      `保存結果が不明です（依頼ID：${pendingId}）。記録が見つからなくても処理中の可能性があります。変更後の内容は下書きです。`;
    pendingCheck.hidden = finished;
    for (const button of cancelButtons) button.hidden = finished;
    pendingClose.hidden = !finished;
    pendingBox.hidden = false;
    idField.readOnly = !!pendingId;
    idField.value = result.requestId;
    staged = null;
    confirm.disabled = true;
    list.replaceChildren();
    if (dialog.open) message.textContent = pendingText.textContent;
    if (result.saved) loadEvents(true);
  }

  function setChecking(value) {
    checking = value;
    pendingCheck.disabled = value;
    for (const button of cancelButtons) button.disabled = value;
  }

  async function cancelPending() {
    if (!authenticated || !companionRole || !pendingId || checking || busy) return;
    const id = pendingId;
    const ticket = ++generation;
    setChecking(true);
    try {
      if (!window.confirm(`依頼ID：${id}\nまだ登録されていない場合、この依頼を取り消します。登録済みの場合は削除せず結果を表示します。よろしいですか？`)) return;
      const result = await CalendarStore.cancelPending(id);
      if (ticket === generation) showReceipt(result,true);
    } catch (error) {
      if (ticket === generation && authenticated && companionRole) {
        pendingText.textContent = `取消結果を確認できません（依頼ID：${id}）。「登録結果を確認」で再度照会してください。`;
        if (dialog.open) message.textContent = pendingText.textContent;
      }
      await handleAuthError(error);
    } finally { setChecking(false); }
  }

  async function restore() {
    if (!authenticated || !companionRole || checking || busy) return;
    const ticket = ++generation;
    setChecking(true);
    try {
      const id = await CalendarStore.pending();
      if (ticket !== generation || !authenticated || !companionRole) return;
      if (!id && !pendingId) return;
      const target = id || pendingId;
      showReceipt({requestId:target,saved:false});
      const lookup = generation;
      const result = await CalendarStore.checkReceipt(target);
      if (lookup === generation) showReceipt(result);
    } catch (error) {
      if (ticket === generation && authenticated && companionRole) {
        pendingText.textContent = error.message;
        pendingCheck.hidden = false;
        pendingClose.hidden = true;
        pendingBox.hidden = false;
      }
      if (error.status === 401 || error.status === 403) await handleAuthError(error);
    } finally {
      setChecking(false);
    }
  }

  CalendarStore.onReceipt?.(showReceipt);
  for (const button of cancelButtons) button.addEventListener('click',cancelPending);
  pendingCheck.addEventListener('click',restore);
  pendingClose.addEventListener('click',() => {
    pendingBox.hidden = true;
    CalendarStore.dismissReceipt();
  });
  window.addEventListener('focus',restore);

  function reset() {
    staged = null;
    confirm.disabled = true;
    list.replaceChildren();
    message.textContent = pendingId ? pendingText.textContent : '';
    idField.value = pendingId;
  }

  function showResult(result, lookup = false) {
    reset();
    $('batch-id').value = result.requestId;
    if (result.cancelled) {
      message.textContent = receiptText(result);
      return;
    }
    if (!result.saved) {
      message.textContent = '保存記録はまだありません。処理中の可能性があります。';
      return;
    }
    message.textContent = `${result.replayed ? '登録済み' : '登録完了'}：予定${result.events}件・Todo${result.todos}件。重複候補${result.skipped}件は除外しました。`;
    if (!lookup) input.value = '';
    loadEvents(true);
  }

  async function run(operation) {
    if (!authenticated || !companionRole || busy) return;
    busy = true;
    dialog.inert = true;
    try {
      await operation();
    } catch (error) {
      message.textContent = error.message;
      if (error.status === 409) {
        staged = null;
        confirm.disabled = true;
      }
      await handleAuthError(error);
    } finally {
      dialog.inert = false;
      busy = false;
    }
  }

  function paint(result) {
    let count = 0;
    for (const {kind,item,skip} of result.entries) {
      const event = kind === 'events';
      const details = event ? `${eventRange(item)} ${eventTime(item)}` : item.date;
      const row = element('li','',`${event ? '予定' : 'Todo'}　${details}　${item.title}`);
      if (event && item.note) row.append(element('p','',item.note));
      for (const link of item.links || []) row.append(element('p','',`${link.label} ${link.url}`));
      if (skip) row.append(element('strong','',`（${skip}：除外）`));
      else count++;
      list.append(row);
    }
    $('batch-id').value = result.requestId;
    confirm.disabled = count === 0;
    message.textContent = `追加対象${count}件・重複候補${result.entries.length - count}件。重複候補以外をまとめて登録します。`;
  }

  $('batch-open').addEventListener('click', () => {
    if (!companionRole) return;
    $('account-dialog').close();
    dialog.showModal();
    restore();
    input.focus();
  });
  $('batch-close').addEventListener('click', () => { if (!busy) dialog.close(); });
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  input.addEventListener('input',reset);
  preview.addEventListener('click', () => run(async () => {
    reset();
    let data;
    try { data = JSON.parse(input.value); }
    catch { throw new Error('JSONの形式を確認してください。'); }
    if (!data || Array.isArray(data) || typeof data !== 'object' || Object.keys(data).some(key => !['events','todos'].includes(key))) {
      throw new Error('eventsとtodosを含むJSONオブジェクトを入力してください。');
    }
    const result = await CalendarStore.request('companion-preview',data);
    if (result.saved) return showResult(result);
    staged = {...data,requestId:result.requestId,preview:result.preview};
    paint(result);
  }));
  confirm.addEventListener('click', () => run(async () => {
    if (!staged) return;
    showResult(await CalendarStore.request('companion-add',staged));
  }));
  $('batch-id').addEventListener('input', () => { staged = null; confirm.disabled = true; list.replaceChildren(); message.textContent = ''; });
  $('batch-check').addEventListener('click', () => run(async () => {
    const id = $('batch-id').value.trim();
    if (!id) throw new Error('照合する依頼IDを入力してください。');
    const receipt = await CalendarStore.checkReceipt(id);
    if (id === pendingId) showReceipt(receipt);
    else showResult(receipt,true);
  }));
  return {
    restore,
    clear() {
      generation++;
      pendingId = '';
      for (const button of cancelButtons) button.hidden = true;
      pendingBox.hidden = true;
      pendingText.textContent = '';
      idField.readOnly = false;
      reset();
      input.value = '';
      dialog.close();
    }
  };
})();
