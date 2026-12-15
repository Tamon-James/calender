window.CompanionBatch = (() => {
  const dialog = $('batch-dialog');
  const input = $('batch-json');
  const preview = $('batch-preview');
  const confirm = $('batch-confirm');
  const message = $('batch-message');
  const list = $('batch-entries');
  let staged = null;
  let busy = false;

  function reset() {
    staged = null;
    confirm.disabled = true;
    list.replaceChildren();
    message.textContent = '';
    $('batch-id').value = '';
  }

  function showResult(result, lookup = false) {
    reset();
    $('batch-id').value = result.requestId;
    if (!result.saved) {
      message.textContent = 'この依頼IDの保存記録はまだありません。元の内容でプレビューしてください。';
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
    const receipt = await CalendarStore.request('companion-result&requestId=' + encodeURIComponent(id));
    showResult({...receipt,replayed:true},true);
  }));
  return {clear() { reset(); input.value = ''; dialog.close(); }};
})();
