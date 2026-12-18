let companionRole = false;
let companionPrototype = false;
const $ = id => document.getElementById(id);
const C = CalendarCore;
const storageKey = 'yohaku-calendar-v1';
let selected = C.dateKey(new Date());
let view = C.parseDate(selected);
let events = [];
let editing = null;
let authenticated = false;
let revision = null;
let saving = false;
let refreshing = false;
let lastRefresh = 0;
let editingVersion = 0;
let editorSnapshot = '';
let indentEnabled = true;
let detailId = null;
let suspendedDialog = null;
const batchOpen = element('button','','予定・Todoをまとめて追加');
batchOpen.id = 'batch-open';
batchOpen.hidden = true;
$('account-user').after(batchOpen);
const shiftPanel = makeShiftPanel();
const shiftGrant = element('form');
shiftGrant.hidden = true;
shiftGrant.id = 'companion-shift-grant';
const shiftGrantStatus = element('p');
const shiftGrantButton = element('button', '', '');
shiftGrant.append(element('h4', '', 'バイト予定だけの照合・登録'), element('p', '', '対象の紫色のバイト予定について、日付・早遅・時刻だけの閲覧と登録・修正を許可します。メモ・他の予定の閲覧や削除は許可しません。'), shiftGrantStatus, shiftGrantButton);
$('sharing-load').before(shiftGrant);
let shiftGrantEnabled = false;
const enableCompanion = element('button','','専用アクセスを再開');
enableCompanion.id = 'companion-enable';
enableCompanion.hidden = true;
const resetCompanion = element('form');
resetCompanion.id = 'companion-reset';
resetCompanion.hidden = true;
const companionPassword = element('input');
Object.assign(companionPassword,{type:'password',required:true,minLength:12,maxLength:72,autocomplete:'new-password'});
const passwordLabel = element('label','','新しい専用パスワード');
passwordLabel.append(companionPassword);
resetCompanion.append(passwordLabel,element('button','','専用パスワードを再設定'));
$('companion-revoke').after(enableCompanion,resetCompanion);
const mobileLayout = window.matchMedia('(max-width: 760px)');
const touchOnly = window.matchMedia('(hover: none) and (pointer: coarse)');
function syncNoteLayout() {
  const note = $('event-note');
  note.wrap = mobileLayout.matches ? 'soft' : 'off';
  note.spellcheck = mobileLayout.matches;
  if (mobileLayout.matches) {
    if (touchOnly.matches) note.removeAttribute('aria-describedby');
    else note.setAttribute('aria-describedby','editor-help');
    setExpanded(false);
  } else {
    note.setAttribute('aria-describedby','editor-help');
  }
}
mobileLayout.addEventListener('change',syncNoteLayout);
touchOnly.addEventListener('change',syncNoteLayout);
const palette = [['#00bdd2','水色'],['#ef321e','赤'],['#4520dc','青紫'],['#ef568b','ピンク'],['#dbb6ef','薄紫'],['#8be49e','薄緑'],['#31995e','緑']];
function showStatus(message) { $('status').textContent = message; $('status').hidden = !message; }
async function loadEvents(force = false) {
  if (!authenticated || refreshing || saving || $('editor').open) return;
  refreshing = true;
  $('refresh').disabled = true;
  try {
    const data = await CalendarStore.request(`events${!force && revision !== null ? `&revision=${encodeURIComponent(revision)}` : ''}`);
    if (!data.unchanged) {
      events = data.events.map(C.normalize);
      const focusedDate = document.activeElement?.matches('.date-cell');
      render();
      if (focusedDate) focusSelectedDate();
    }
    if (data.unchanged) window.CalendarTodos?.load(selected);
    revision = data.revision;
    lastRefresh = Date.now();
    showStatus('');
  } catch (error) { showStatus(error.message); await handleAuthError(error); }
  finally { refreshing = false; $('refresh').disabled = false; }
}
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function makeShiftPanel() {
  const button = element('button', '', 'バイト予定を照合・登録');
  button.type = 'button';
  button.hidden = true;
  batchOpen.after(button);
  const dialog = element('dialog');
  dialog.id = 'companion-shifts-dialog';
  dialog.setAttribute('aria-labelledby', 'companion-shifts-heading');
  const heading = element('h2', '', 'バイト予定の照合・登録');
  heading.id = 'companion-shifts-heading';
  const close = element('button', '', '閉じる');
  close.type = 'button';
  const month = element('input');
  Object.assign(month, {type:'month', required:true, placeholder:'YYYY-MM'});
  const monthLabel = element('label', '', '年月');
  monthLabel.append(month);
  const read = element('button', '', '月のバイト予定を読み込む');
  read.type = 'button';
  const status = element('p');
  status.setAttribute('role', 'status');
  const list = element('ul');
  const edit = element('section');
  edit.hidden = true;
  const roster = element('textarea');
  Object.assign(roster, {placeholder:'YYYY-MM-DD 早 HH:MM HH:MM\nYYYY-MM-DD 遅 HH:MM HH:MM', rows:6});
  const rosterLabel = element('label', '', 'シフト表（1行につき 日付・早または遅・開始時刻・終了時刻）');
  rosterLabel.append(roster);
  const preview = element('button', '', '登録前に差分を確認');
  preview.type = 'button';
  const previewList = element('ul');
  const save = element('button', '', '表示した変更を確定');
  save.type = 'button';
  save.hidden = true;
  edit.append(rosterLabel, preview, previewList, save);
  dialog.append(heading, monthLabel, read, status, list, edit, close);
  document.body.append(dialog);
  let run = 0;
  let snapshot = null;
  let plan = null;
  const names = {early:'早番', late:'遅番', unknown:'早遅未指定'};
  const outcomes = {added:'追加', updated:'既存予定を修正', unchanged:'変更なし', ambiguous:'複数または日またぎの予定のため未変更'};
  const describe = entry => names[entry.shift] + (entry.multiDay ? '（複数日）' : entry.time ? ' ' + entry.time + '〜' + entry.endTime : '（終日）');

  function clearPlan() {
    plan = null;
    previewList.replaceChildren();
    save.hidden = true;
  }
  function clearMonth() {
    run++;
    snapshot = null;
    edit.hidden = true;
    list.replaceChildren();
    status.textContent = '';
    clearPlan();
  }
  function reset() {
    clearMonth();
    roster.value = '';
    if (dialog.open) dialog.close();
  }
  async function readMonth() {
    clearMonth();
    if (!month.checkValidity() || !/^\d{4}-\d{2}$/.test(month.value)) {
      status.textContent = '年月を YYYY-MM で入力してください。';
      return;
    }
    const request = run;
    status.textContent = '読み込み中…';
    try {
      const data = await CalendarStore.request('companion-shifts&month=' + encodeURIComponent(month.value));
      if (run !== request || !dialog.open) return;
      snapshot = data;
      for (const day of data.days) {
        list.append(element('li', '', day.date + '：' + day.entries.map(describe).join('、')));
      }
      edit.hidden = false;
      status.textContent = data.days.length ? '読み込みました。' : '権限の対象となるバイト予定はありません。';
    } catch (error) {
      if (run !== request || !dialog.open) return;
      status.textContent = error.message;
      if (error.status === 401 || error.code === 'companion_session_restored') await handleAuthError(error);
    }
  }
  button.addEventListener('click', () => {
    clearMonth();
    month.value = selected.slice(0, 7);
    dialog.showModal();
    void readMonth();
  });
  close.addEventListener('click', reset);
  dialog.addEventListener('cancel', event => { event.preventDefault(); reset(); });
  month.addEventListener('input', clearMonth);
  read.addEventListener('click', () => { void readMonth(); });
  roster.addEventListener('input', clearPlan);
  preview.addEventListener('click', () => {
    if (!snapshot || snapshot.month !== month.value || save.disabled) return;
    clearPlan();
    const seen = new Set();
    const candidate = [];
    for (const line of roster.value.trim().split(/\r?\n/)) {
      if (!line.trim()) continue;
      const match = /^(\d{4}-\d{2}-\d{2})[\s　]+([早遅])(?:番)?[\s　]+((?:[01]\d|2[0-3]):[0-5]\d)[\s　]+((?:[01]\d|2[0-3]):[0-5]\d)$/.exec(line.trim());
      if (!match || !C.validDate(match[1]) || !match[1].startsWith(snapshot.month + '-') || seen.has(match[1]) || match[4] <= match[3]) {
        status.textContent = '読み込んだ月の日付・早遅・開始終了時刻を、重複なしで入力してください。';
        clearPlan();
        return;
      }
      seen.add(match[1]);
      candidate.push({date:match[1], shift:match[2] === '早' ? 'early' : 'late', time:match[3], endTime:match[4]});
    }
    if (!candidate.length) { status.textContent = '登録するシフトを入力してください。'; return; }
    for (const item of candidate) {
      const entries = snapshot.days.find(day => day.date === item.date)?.entries || [];
      const {time:start, endTime:end} = item;
      let result = '追加';
      if (entries.length > 1 || entries[0]?.multiDay) result = outcomes.ambiguous;
      else if (entries[0]) result = entries[0].shift === item.shift && entries[0].time === start && entries[0].endTime === end ? '変更なし' : '既存予定を修正';
      const previous = entries.length ? entries.map(describe).join('、') : '登録なし';
      previewList.append(element('li', '', item.date + '：' + previous + ' → ' + names[item.shift] + ' ' + start + '〜' + end + '（' + result + '）'));
    }
    for (const day of snapshot.days.filter(day => !seen.has(day.date))) {
      previewList.append(element('li', '', day.date + '：カレンダーのみ（変更なし）'));
    }
    plan = {month:snapshot.month, version:snapshot.version, shifts:candidate};
    save.hidden = false;
    status.textContent = '差分を確認してください。確定するまで変更しません。';
  });
  save.addEventListener('click', async () => {
    if (!plan || save.disabled) return;
    const submitted = plan;
    const request = run;
    clearPlan();
    save.disabled = true;
    roster.disabled = true;
    status.textContent = '登録中…';
    try {
      const result = await CalendarStore.request('companion-shifts-save', submitted);
      if (run !== request || !dialog.open) return;
      roster.value = '';
      await readMonth();
      if (dialog.open && snapshot && run === request + 1) {
        status.textContent = result.changes.map(change => change.date + '：' + outcomes[change.status]).join('、');
      }
    } catch (error) {
      if (run !== request || !dialog.open) return;
      clearMonth();
      status.textContent = error.message + ' 再度読み込んで、結果を確認してください。';
      if (error.status === 401 || error.code === 'companion_session_restored') await handleAuthError(error);
    } finally { save.disabled = false; roster.disabled = false; }
  });
  return {setCompanion(active) { button.hidden = !active; if (!active) reset(); }, reset};
}

function eventTime(item) { return item.time ? `${item.time}${item.endTime ? `–${item.endTime}` : ''}` : '終日'; }
function eventRange(item) { return item.date === item.endDate ? item.date : `${item.date} ～ ${item.endDate}`; }
function timeDescription(item) {
  if (!item.time) return '終日';
  if (item.date === item.endDate) return eventTime(item);
  return `${item.date.slice(5).replace('-','/')} ${item.time} ～ ${item.endDate.slice(5).replace('-','/')}${item.endTime ? ` ${item.endTime}` : ''}`;
}
function selectDate(key, openAgenda = true) {
  selected = key;
  if (openAgenda) document.querySelector('.workspace').classList.add('agenda-open');
  if (mobileLayout.matches) document.querySelector('.day-content').scrollTop = 0;
  document.querySelectorAll('.date-cell').forEach(button => {
    button.classList.toggle('selected', button.dataset.date === key);
    button.setAttribute('aria-pressed', String(button.dataset.date === key));
    button.tabIndex = button.dataset.date === key ? 0 : -1;
  });
  renderAgenda();
}
function render() {
  const today = C.dateKey(new Date());
  const year = view.getFullYear();
  const month = view.getMonth();
  $('month-title').textContent = `${year}年 ${month + 1}月`;
  $('prev').disabled = year === 1900 && month === 0;
  $('next').disabled = year === 2100 && month === 11;
  $('weeks').replaceChildren();
  const weeks = C.monthWeeks(year,month);
  $('weeks').style.setProperty('--week-count', weeks.length);
  for (const dates of weeks) {
    const {segments, lanes} = C.weekLayout(events, dates);
    const week = element('div', 'week');
    week.style.setProperty('--lanes', Math.max(1,lanes));
    const rowSizes = Array.from({length:Math.max(1,lanes)},(_,lane) => segments.some(segment => segment.lane === lane && segment.event.time && segment.start === segment.end) ? '44px' : 'var(--slot)');
    week.style.gridTemplateRows = `29px ${rowSizes.join(' ')} minmax(8px,1fr)`;
    dates.forEach((date,index) => {
      const day = C.parseDate(date);
      const button = element('button', `date-cell${day.getMonth() !== month ? ' outside' : ''}${date === selected ? ' selected' : ''}${date === today ? ' is-today' : ''}${index === 0 ? ' sunday' : index === 6 ? ' saturday' : ''}`);
      button.dataset.date = date;
      button.tabIndex = date === selected ? 0 : -1;
      button.style.gridColumn = index + 1;
      button.disabled = !C.validDate(date);
      button.setAttribute('aria-label', `${date}、予定${events.filter(item => C.covers(item,date)).length}件`);
      button.setAttribute('aria-pressed', String(date === selected));
      if (date === today) button.setAttribute('aria-current','date');
      button.append(element('span','date-number',day.getDate()));
      const more = element('span','mobile-more');
      more.hidden = true;
      button.append(more);
      button.addEventListener('click', () => selectDate(date));
      week.append(button);
    });
    for (const segment of segments) {
      const {event:item,start,end,lane} = segment;
      const button = element('button', `event-bar${item.date < dates[0] ? ' continues-before' : ''}${item.endDate > dates[6] ? ' continues-after' : ''}`);
      button.dataset.lane = lane;
      button.tabIndex = -1;
      button.dataset.start = start;
      button.dataset.end = end;
      if (item.title.trim() && item.time && start === end) button.classList.add('timed-single');
      button.style.gridColumn = `${start + 1} / ${end + 2}`;
      button.style.gridRow = lane + 2;
      button.style.backgroundColor = item.color;
      button.style.color = C.foreground(item.color);
      button.title = `${item.title || 'タイトルなし'}\n${eventRange(item)} ${timeDescription(item)}`;
      button.setAttribute('aria-label', `${item.title || 'タイトルなし'}、${eventRange(item)}、${timeDescription(item)}`);
      if (item.title.trim() && item.time) {
        const time = element('time','',item.date < dates[0] ? '継続' : item.time);
        if (item.endTime && item.date === item.endDate) time.append(element('span','end-time',`–${item.endTime}`));
        button.append(time);
      }
      button.append(element('span','',item.title));
      button.addEventListener('click', event => {
        if (mobileLayout.matches) {
          const bounds = week.getBoundingClientRect();
          const index = event.detail ? Math.max(start,Math.min(end,Math.floor((event.clientX - bounds.left) / (bounds.width / 7)))) : start;
          selectDate(dates[index]);
          openEditor(item);
        } else { selectDate(C.covers(item,selected) ? selected : dates[start]); openEditor(item); }
      });
      week.append(button);
    }
    $('weeks').append(week);
  }
  renderAgenda();
  fitMobileWeeks();
}
function fitMobileWeeks() {
  const style = getComputedStyle($('weeks'));
  const dayHeight = parseFloat(style.getPropertyValue('--month-day-height'));
  const eventHeight = parseFloat(style.getPropertyValue('--month-event-height'));
  const moreHeight = parseFloat(style.getPropertyValue('--month-more-height'));
  document.querySelectorAll('.week').forEach(week => {
    const bars = [...week.querySelectorAll('.event-bar')];
    const available = week.clientHeight - dayHeight - 1;
    const capacityFor = reserve => eventHeight > 0 ? Math.max(0, Math.floor((available - reserve) / eventHeight)) : 0;
    const allRows = capacityFor(0);
    const capacity = bars.some(bar => Number(bar.dataset.lane) >= allRows) ? capacityFor(moreHeight) : allRows;
    week.style.setProperty('--mobile-tracks', capacity ? `repeat(${capacity},var(--month-event-height))` : '0px');
    const counts = Array(7).fill(0);
    bars.forEach(bar => {
      bar.hidden = mobileLayout.matches && Number(bar.dataset.lane) >= capacity;
      if (bar.hidden) for (let index = Number(bar.dataset.start); index <= Number(bar.dataset.end); index++) counts[index]++;
    });
    week.querySelectorAll('.mobile-more').forEach((more,index) => {
      more.hidden = !mobileLayout.matches || !counts[index];
      more.textContent = `+${counts[index]}`;
    });
  });
}
function renderAgenda() {
  window.CalendarTodos?.load(selected);
  $('selected-title').textContent = C.parseDate(selected).toLocaleDateString('ja-JP',{month:'long',day:'numeric',weekday:'short'});
  const items = events.filter(item => C.covers(item,selected)).sort((a,b) => C.compareAgenda(a,b,selected));
  $('agenda-list').replaceChildren();
  if (!items.length) $('agenda-list').append(element('p','empty','予定なし'));
  for (const item of items) {
    const article = element('article','agenda-event');
    article.style.setProperty('--event-color',item.color);
    const button = element('button','event-open');
    button.dataset.eventId = item.id;
    button.append(element('time','',timeDescription(item)),element('strong','',(item.title || 'タイトルなし') + (Number(item.creatorId) === 2 ? '（ちょうちん）' : '')));
    button.setAttribute('aria-label',`${item.title || 'タイトルなし'}${companionRole ? 'の詳細' : 'を編集'}`);
    button.addEventListener('click', () => openEditor(item));
    article.append(button);
    if (item.date !== item.endDate) article.append(element('p','event-dates',eventRange(item)));
    if (item.note) article.append(element('pre','event-note',item.note));
    for (const link of item.links) {
      const anchor = element('a','event-link',link.label || link.url);
      anchor.href = link.url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      article.append(anchor);
    }
    $('agenda-list').append(article);
  }
}
function openDetails(item) {
  detailId = item.id;
  $('edit-details').hidden = companionRole;
  $('details-title').textContent = (item.title || 'タイトルなし') + (Number(item.creatorId) === 2 ? '（ちょうちん）' : '');
  $('details-title').style.borderLeftColor = item.color;
  $('details-date').textContent = eventRange(item);
  $('details-time').textContent = timeDescription(item);
  $('details-note').textContent = item.note;
  $('details-note').hidden = !item.note;
  $('details-links').replaceChildren();
  for (const link of item.links) {
    const anchor = element('a','event-link',link.label || link.url);
    anchor.href = link.url;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    $('details-links').append(anchor);
  }
  $('details').showModal();
}
$('close-details').addEventListener('click', () => $('details').close());
$('edit-details').addEventListener('click', () => {
  const item = events.find(event => event.id === detailId);
  $('details').close();
  if (item) openEditor(item);
});
$('close-agenda').addEventListener('click', () => document.querySelector('.workspace').classList.remove('agenda-open'));
let mobileTodoExpanded = false;
function syncMobileTodo() {
  const toggle = $('toggle-day-todo');
  const section = $('day-todo-section');
  const mobile = mobileLayout.matches;
  const focusInTodo = section.contains(document.activeElement);
  const focusOnToggle = document.activeElement === toggle;
  toggle.hidden = !mobile;
  toggle.setAttribute('aria-expanded', String(mobileTodoExpanded));
  toggle.textContent = mobileTodoExpanded ? 'Todoを閉じる' : 'Todoを開く';
  section.hidden = mobile && !mobileTodoExpanded;
  if (section.hidden && focusInTodo) toggle.focus({preventScroll:true});
  if (!mobile && focusOnToggle) $('todo-input').focus({preventScroll:true});
}
$('toggle-day-todo').addEventListener('click', () => {
  if (!mobileLayout.matches) return;
  mobileTodoExpanded = !mobileTodoExpanded;
  syncMobileTodo();
  document.querySelector('.day-content').scrollTop = 0;
});
mobileLayout.addEventListener('change', syncMobileTodo);
syncMobileTodo();
const customPaletteLimit = 12;

function customPaletteKey() {
  return 'calendar-colors-v1:' + JSON.stringify([
    new URL('.',location.href).pathname, companionRole ? 'companion' : 'owner', $('account-user').textContent
  ]);
}

function paletteHex(color) {
  return typeof color === 'string' && color.length === 7 && /^#[0-9a-f]{6}$/i.test(color);
}

function extraColors(key) {
  let list;
  const raw = localStorage.getItem(key);
  if (raw === null) return [];
  try { list = JSON.parse(raw); }
  catch { return []; }
  if (!Array.isArray(list)) return [];
  return [...new Set(list.filter(paletteHex).map(color => color.toLowerCase()))]
    .filter(color => !palette.some(([preset]) => color === preset))
    .slice(0,customPaletteLimit);
}

function renderColors() {
  $('colors').replaceChildren();
  let custom = [];
  try { custom = extraColors(customPaletteKey()); }
  catch {}
  const activeColor = $('event-color').value;
  const isCustom = custom.includes(activeColor);
  $('palette-add').disabled = isCustom || palette.some(([preset]) => preset === activeColor);
  $('palette-remove').hidden = !isCustom;
  const colors = [...palette,...custom.map(color => [color,`カスタム色 ${color}`])];
  for (const [color,label] of colors) {
    const active = color === activeColor;
    const button = element('button','swatch',active ? '✓' : '');
    button.type = 'button';
    button.style.backgroundColor = color;
    button.style.color = C.foreground(color);
    button.setAttribute('aria-label',label);
    button.setAttribute('title',label);
    button.setAttribute('aria-pressed',String(active));
    button.addEventListener('click', () => {
      $('event-color').value = color;
      $('palette-status').textContent = '';
      renderColors();
      $('colors').querySelector('[aria-pressed="true"]').focus();
    });
    $('colors').append(button);
  }
}
function addLink(link = {label:'',url:''}) {
  const row = element('div','link-row');
  const label = element('input');
  label.placeholder = '表示名（任意）';
  label.setAttribute('aria-label','URLの表示名');
  label.maxLength = 160;
  label.value = link.label;
  const url = element('input');
  url.type = 'url';
  url.placeholder = 'https://…';
  url.setAttribute('aria-label','添付URL');
  url.value = link.url;
  url.addEventListener('input', () => url.setCustomValidity(''));
  const remove = element('button','','×');
  remove.type = 'button';
  remove.setAttribute('aria-label','このURLを削除');
  remove.addEventListener('click', () => { row.remove(); $('add-link').focus(); });
  row.append(label,url,remove);
  $('link-fields').append(row);
  return label;
}
function syncTime() {
  const allDay = $('all-day').checked;
  $('start-time-field').hidden = allDay;
  $('end-time-field').hidden = allDay;
  $('event-time').disabled = allDay;
  $('event-end-time').disabled = allDay;
  $('event-time').required = !allDay;
}
function updateCursor() {
  const text = $('event-note').value.slice(0,$('event-note').selectionStart);
  const lines = text.split('\n');
  $('cursor-position').textContent = `行 ${lines.length}, 列 ${lines.at(-1).length + 1}`;
}
function updateNote() {
  $('line-numbers').textContent = Array.from({length:$('event-note').value.split('\n').length},(_,i) => i + 1).join('\n');
  $('line-numbers').style.transform = `translateY(-${$('event-note').scrollTop}px)`;
  updateCursor();
}
function formState() {
  return JSON.stringify({values:[...$('event-form').querySelectorAll('input,textarea')].map(input => ['checkbox','radio'].includes(input.type) ? input.checked : input.value)});
}
function openEditor(item, focusNote = false) {
  if (companionRole && item) { openDetails(item); return; }
  if (!authenticated || saving) return;
  editing = item?.id || null;
  editingVersion = item?.version || 0;
  $('event-form').reset();
  $('event-form').querySelectorAll('input').forEach(input => input.setCustomValidity(''));
  $('editor-title').textContent = item ? '予定を編集' : '新規予定';
  $('event-title').value = item?.title || '';
  $('event-date').value = item?.date || selected;
  $('event-end-date').value = item?.endDate || selected;
  $('event-color').value = item?.color || palette[0][0];
  $('palette-status').textContent = '';
  $('all-day').checked = !item?.time;
  $('timed-event').checked = Boolean(item?.time);
  $('event-time').value = item?.time || '09:00';
  $('event-end-time').value = item?.endTime || '';
  $('event-note').value = item?.note || '';
  $('event-note').scrollTop = 0;
  $('link-fields').replaceChildren();
  for (const link of item?.links || []) addLink(link);
  $('delete').hidden = !item;
  $('form-error').hidden = true;
  setExpanded(false);
  syncTime();
  renderColors();
  updateNote();
  editorSnapshot = formState();
  $('editor').showModal();
  (focusNote ? $('event-note') : $('event-title')).focus();
}
function closeEditor() {
  if (saving) return;
  if (formState() !== editorSnapshot && !confirm('保存していない変更を破棄しますか？')) return;
  $('editor').close();
}
function formError(message) { $('form-error').textContent = message; $('form-error').hidden = false; }
async function persist(item, deleting = false) {
  if (saving) return false;
  saving = true;
  $('event-form').inert = true;
  try {
    const result = await CalendarStore.request(deleting ? 'delete' : 'save', deleting ? {id:editing, version:editingVersion} : {event:item,version:editingVersion});
    if (result.replayed) {
      revision = null;
      return 'refresh';
    }
    events = events.filter(existing => existing.id !== (deleting ? editing : item.id));
    if (!deleting) events.push(C.normalize(result.event));
    revision = null;
    showStatus('');
    return true;
  } catch (error) { formError(error.message); await handleAuthError(error); return false; }
  finally { saving = false; $('event-form').inert = false; }
}
$('event-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (saving) return;
  $('form-error').hidden = true;
  const title = $('event-title').value.trim();
  const links = [];
  for (const row of $('link-fields').children) {
    const [label,url] = row.querySelectorAll('input');
    if (!url.value.trim() && !label.value.trim()) continue;
    if (!C.validUrl(url.value.trim())) { url.setCustomValidity('http:// または https:// のURLを入力してください。'); url.reportValidity(); return; }
    links.push({label:label.value.trim(),url:url.value.trim()});
  }
  let item;
  try {
    item = C.normalize({id:editing || crypto.randomUUID(),title,date:$('event-date').value,endDate:$('event-end-date').value,time:$('all-day').checked ? '' : $('event-time').value,endTime:$('all-day').checked ? '' : $('event-end-time').value,color:$('event-color').value,note:$('event-note').value,links});
  } catch (error) { formError(`保存できません。開始・終了の順序をご確認ください。${error.message}`); return; }
  const saved = await persist(item);
  if (!saved) return;
  selected = item.date;
  view = C.parseDate(selected);
  $('editor').close();
  render();
  if (saved === 'refresh') await loadEvents(true);
  if (!mobileLayout.matches) focusSelectedDate();
});
$('event-title').addEventListener('input', () => $('event-title').setCustomValidity(''));
$('event-date').addEventListener('change', () => { if ($('event-end-date').value < $('event-date').value) $('event-end-date').value = $('event-date').value; });
for (const id of ['all-day','timed-event']) $(id).addEventListener('change',syncTime);
$('event-color').addEventListener('input',() => {
  $('palette-status').textContent = '';
  renderColors();
});
function changeCustomPalette(removing) {
  if (!authenticated || saving) return;
  const color = $('event-color').value;
  if (!paletteHex(color) || palette.some(([preset]) => preset === color)) return;
  const status = $('palette-status');
  try {
    const key = customPaletteKey();
    const colors = extraColors(key);
    if (colors.includes(color) !== removing) { renderColors(); return; }
    if (!removing && colors.length >= customPaletteLimit) {
      status.textContent = `追加は${customPaletteLimit}色までです。先に不要な色をパレットから外してください。`;
      return;
    }
    localStorage.setItem(key,JSON.stringify(removing ? colors.filter(entry => entry !== color) : [...colors,color]));
    renderColors();
    status.textContent = removing ? 'パレットから外しました。予定の色は変わりません。' : 'パレットに追加しました。';
    (removing ? $('palette-add') : $('colors').querySelector('[aria-pressed="true"]')).focus();
  } catch {
    status.textContent = 'このブラウザにパレットを保存できません。予定にはこの色を使えます。';
  }
}
$('palette-add').addEventListener('click',() => changeCustomPalette(false));
$('palette-remove').addEventListener('click',() => changeCustomPalette(true));
window.addEventListener('storage',event => {
  if (authenticated && $('editor').open && (event.key === null || event.key === customPaletteKey())) renderColors();
});
$('add-link').addEventListener('click', () => addLink().focus());
$('cancel').addEventListener('click',closeEditor);
$('editor').addEventListener('cancel', event => { event.preventDefault(); closeEditor(); });
$('editor').addEventListener('close', () => { if (!mobileLayout.matches) focusSelectedDate(); });
$('delete').addEventListener('click', async () => {
  if (saving) return;
  if (!confirm('この予定を削除しますか？')) return;
  if (await persist(null,true)) { $('editor').close(); render(); }
});
for (const id of ['add','add-day']) $(id).addEventListener('click', () => openEditor());
function showMonth(year, month) {
  const key = C.monthStartKey(year, month);
  if (!key) return;
  selected = key;
  view = C.parseDate(key);
  render();
}
function turnMonth(offset) {
  const target = new Date(view.getFullYear(), view.getMonth() + offset, 1);
  showMonth(target.getFullYear(), target.getMonth() + 1);
}
for (const [id,offset] of [['prev',-1],['next',1]]) $(id).addEventListener('click', () => turnMonth(offset));
$('pick-month').addEventListener('click', () => {
  $('pick-year').value = view.getFullYear();
  $('pick-month-number').value = view.getMonth() + 1;
  $('month-picker').showModal();
});
$('cancel-month-picker').addEventListener('click', () => $('month-picker').close());
$('month-picker-form').addEventListener('submit', event => {
  event.preventDefault();
  const year = $('pick-year').valueAsNumber;
  const month = Number($('pick-month-number').value);
  if (!C.monthStartKey(year, month)) return;
  showMonth(year, month);
  $('month-picker').close();
});
let monthTouch = null;
const calendarWeeks = $('weeks');
calendarWeeks.addEventListener('touchstart', event => {
  monthTouch = null;
  if (!mobileLayout.matches || event.touches.length !== 1) return;
  const {identifier, clientX, clientY} = event.touches[0];
  monthTouch = {identifier, clientX, clientY};
}, {passive:true});
calendarWeeks.addEventListener('touchmove', event => {
  if (!monthTouch || event.touches.length !== 1) { monthTouch = null; return; }
  const touch = event.touches[0];
  const dx = Math.abs(touch.clientX - monthTouch.clientX);
  const dy = Math.abs(touch.clientY - monthTouch.clientY);
  if (touch.identifier !== monthTouch.identifier || (dy >= 12 && dy > dx)) monthTouch = null;
}, {passive:true});
calendarWeeks.addEventListener('touchcancel', () => { monthTouch = null; }, {passive:true});
calendarWeeks.addEventListener('touchend', event => {
  const start = monthTouch;
  monthTouch = null;
  if (!start || !mobileLayout.matches || event.touches.length !== 0) return;
  const touch = Array.from(event.changedTouches).find(touch => touch.identifier === start.identifier);
  if (!touch) return;
  const offset = C.monthSwipeOffset(touch.clientX - start.clientX, touch.clientY - start.clientY);
  if (!offset) return;
  if (event.cancelable) event.preventDefault();
  turnMonth(offset);
}, {passive:false});
$('today').addEventListener('click', () => { selected = C.dateKey(new Date()); view = C.parseDate(selected); render(); });
function setExpanded(expanded) {
  document.querySelector('.notes-section').classList.toggle('expanded',expanded);
  $('expand-note').setAttribute('aria-pressed',String(expanded));
  $('expand-note').textContent = expanded ? '戻す' : '拡大';
}
$('expand-note').addEventListener('click', () => setExpanded($('expand-note').getAttribute('aria-pressed') !== 'true'));
$('indent-toggle').addEventListener('click', () => { indentEnabled = !indentEnabled; $('indent-toggle').textContent = `Tab字下げ ${indentEnabled ? 'ON' : 'OFF'}`; $('indent-toggle').setAttribute('aria-pressed',String(indentEnabled)); });
$('event-note').addEventListener('input',updateNote);
$('event-note').addEventListener('scroll', () => { $('line-numbers').style.transform = `translateY(-${$('event-note').scrollTop}px)`; });
for (const name of ['click','keyup','select']) $('event-note').addEventListener(name,updateCursor);
$('event-note').addEventListener('keydown', event => {
  if (event.key !== 'Tab' || !indentEnabled || (mobileLayout.matches && touchOnly.matches) || event.isComposing || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  event.preventDefault();
  const input = $('event-note');
  const changed = C.indentText(input.value,input.selectionStart,input.selectionEnd,event.shiftKey);
  input.value = changed.value;
  input.setSelectionRange(changed.start,changed.end);
  updateNote();
});
$('editor').addEventListener('keydown', event => {
  if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyM' && !event.isComposing) { event.preventDefault(); $('event-note').focus(); }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'm' && !event.isComposing) { event.preventDefault(); $('indent-toggle').click(); }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && !event.isComposing) { event.preventDefault(); $('event-form').requestSubmit(); }
  if (event.key === 'Escape' && $('expand-note').getAttribute('aria-pressed') === 'true') { event.preventDefault(); event.stopPropagation(); setExpanded(false); }
});
function focusSelectedDate() {
  document.querySelector(`.date-cell[data-date="${selected}"]`)?.focus({preventScroll:true});
}
function navigateToDate(key) {
  if (!C.validDate(key)) return;
  const next = C.parseDate(key);
  if (mobileLayout.matches) document.querySelector('.workspace').classList.remove('agenda-open');
  if (next.getFullYear() !== view.getFullYear() || next.getMonth() !== view.getMonth()) {
    view = next;
    selected = key;
    render();
  } else selectDate(key,false);
  focusSelectedDate();
}
function focusAgenda() {
  document.querySelector('.workspace').classList.add('agenda-open');
  (document.querySelector('#agenda-list .event-open') || $('add-day')).focus();
}
function returnToCalendar() {
  if (mobileLayout.matches) document.querySelector('.workspace').classList.remove('agenda-open');
  focusSelectedDate();
}
document.addEventListener('keydown', event => {
  if (!authenticated || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]')) return;
  const target = event.target;
  if (!(target instanceof HTMLElement) || target.isContentEditable || target.closest('input,textarea,select')) return;
  const inCalendar = target === document.body || Boolean(target.closest('.calendar'));
  const inAgenda = Boolean(target.closest('.agenda'));
  if (!inCalendar && !inAgenda) return;
  if (event.shiftKey && ['ArrowLeft','ArrowRight'].includes(event.key)) {
    event.preventDefault();
    navigateToDate(C.shiftMonth(selected,event.key === 'ArrowLeft' ? -1 : 1));
    return;
  }
  if (event.key === '?') { event.preventDefault(); $('keyboard-help').showModal(); return; }
  if (event.shiftKey) return;
  const offsets = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7};
  if (inCalendar && event.key in offsets) {
    event.preventDefault();
    navigateToDate(C.shiftDate(selected,offsets[event.key]));
  } else if (inAgenda && ['ArrowUp','ArrowDown'].includes(event.key)) {
    const buttons = [...document.querySelectorAll('#agenda-list .event-open')];
    const index = buttons.indexOf(target);
    if (buttons.length) {
      event.preventDefault();
      buttons[Math.max(0,Math.min(buttons.length - 1,index + (event.key === 'ArrowUp' ? -1 : 1)))].focus();
    }
  } else if (event.key === 'Enter' && target.matches('.date-cell')) {
    event.preventDefault(); focusAgenda();
  } else if (event.key === 'Escape' && inAgenda) {
    event.preventDefault(); returnToCalendar();
  } else if (event.key.toLowerCase() === 'm' && inAgenda && target.matches('.event-open')) {
    const item = events.find(item => item.id === target.dataset.eventId);
    if (item) { event.preventDefault(); openEditor(item,true); }
  } else if (event.key.toLowerCase() === 'n') {
    event.preventDefault(); openEditor();
  } else if (event.key.toLowerCase() === 't') {
    event.preventDefault(); navigateToDate(C.dateKey(new Date()));
  } else if (event.key === 'F6') {
    event.preventDefault(); inAgenda ? returnToCalendar() : focusAgenda();
  }
});
$('show-keyboard-help').addEventListener('click', () => $('keyboard-help').showModal());
$('close-keyboard-help').addEventListener('click', () => $('keyboard-help').close());
window.addEventListener('beforeunload', event => { if ($('editor').open && formState() !== editorSnapshot) { event.preventDefault(); event.returnValue = ''; } });
syncNoteLayout();
render();
new ResizeObserver(fitMobileWeeks).observe($('weeks'));
mobileLayout.addEventListener('change',fitMobileWeeks);

async function checkSession() {
  $('auth-submit').disabled = true;
  try {
    const session = await CalendarStore.request('session');
    $('auth-remember-label').hidden = !session.companionPrototype;
    if (session.authenticated) await signedIn(session);
    else {
      authenticated = false;
      events = [];
      revision = null;
      suspendedDialog ||= ['editor','batch-dialog'].find(id => $(id).open);
      for (const id of ['editor','details','account-dialog','batch-dialog']) $(id).close();
      render();
      shiftPanel.setCompanion(false);
      document.querySelector('.workspace').hidden = true;
      if (!$('auth-dialog').open) $('auth-dialog').showModal();
    }
    $('auth-error').textContent = session.accountRequired ? '管理者によるアカウント作成が必要です。database/README.mdの手順をご確認ください。' : !session.authenticated && $('account-user').textContent ? 'ログイン期限が切れました。同じアカウントで再ログインすると入力を続けられます。' : '';
    $('auth-submit').disabled = !!session.accountRequired;
  } catch (error) {
    if ((error.network || error.status >= 500) && !$('editor').open && await window.CalendarOffline?.snapshot()) {
      location.replace('offline.html');
      return;
    }
    window.CalendarOffline?.hidePreview();
    $('auth-error').textContent = error.message;
    if (!$('auth-dialog').open) $('auth-dialog').showModal();
  }
}
function clearAccountState() {
  suspendedDialog = null;
  $('editor').close();
  $('details').close();
  $('event-form').reset();
  $('link-fields').replaceChildren();
  $('sharing-list').replaceChildren();
  $('password-form').reset();
  $('companion-form').reset();
  resetCompanion.reset();
  window.CompanionBatch?.clear();
  shiftPanel.reset();
  shiftGrant.hidden = true;
  window.CalendarTodos?.clearDrafts?.();
}
async function signedIn(session) {
  if ($('account-user').textContent && ($('account-user').textContent !== session.username || companionRole !== (session.role === 'companion'))) clearAccountState();
  authenticated = true;
  companionRole = session.role === 'companion';
  companionPrototype = !!session.companionPrototype;
  document.querySelector('.account-actions').hidden = companionRole;
  $('password-form').hidden = companionRole || $('account').dataset.demo === 'true';
  $('legacy-export').hidden = companionRole;
  batchOpen.hidden = !companionRole;
  shiftPanel.setCompanion(companionRole);
  $('companion-admin').hidden = !companionPrototype || companionRole;
  $('auth-remember').checked = false;
  $('account-user').textContent = session.username;
  if (companionRole) window.CalendarOffline?.hidePreview();
  document.querySelector('.workspace').hidden = false;
  $('auth-dialog').close();
  $('auth-password').value = '';
  await loadEvents(true);
  window.CalendarOffline?.hidePreview();
  if (authenticated && companionRole) window.CompanionBatch?.restore();
  if (authenticated && suspendedDialog) {
    $(suspendedDialog).showModal();
    suspendedDialog = null;
  }
}
async function handleAuthError(error) {
  if (error.status !== 401 && error.status !== 403) return;
  authenticated = false;
  await checkSession();
}
$('auth-dialog').addEventListener('cancel', event => event.preventDefault());
$('auth-retry').addEventListener('click',checkSession);
$('auth-form').addEventListener('submit', async event => {
  event.preventDefault();
  if ($('auth-submit').disabled) return;
  $('auth-submit').disabled = true;
  try {
    const session = await CalendarStore.request('login',{username:$('auth-user').value,password:$('auth-password').value,remember:$('auth-remember').checked});
    await signedIn(session);
  } catch (error) { $('auth-error').textContent = error.message; }
  finally { $('auth-submit').disabled = false; }
});
$('account').addEventListener('click', () => { $('account-message').textContent = ''; $('account-dialog').showModal(); });
$('close-account').addEventListener('click', () => $('account-dialog').close());
$('refresh').addEventListener('click', () => {
  loadEvents(true);
  window.CalendarOffline?.schedule();
});
let foregroundRefresh;
function refreshOnReturn() {
  if (document.hidden || foregroundRefresh) return;
  foregroundRefresh = setTimeout(() => {
    foregroundRefresh = undefined;
    if (window.CalendarOffline?.enabled() || Date.now() - lastRefresh > 15000) loadEvents();
    window.CalendarOffline?.schedule();
  },100);
}
window.addEventListener('focus',refreshOnReturn);
window.addEventListener('online',refreshOnReturn);
window.addEventListener('pageshow',event => { if (event.persisted) refreshOnReturn(); });
document.addEventListener('visibilitychange',refreshOnReturn);
$('logout').addEventListener('click', async () => {
  try {
    await CalendarStore.request('logout',{});
    clearAccountState();
    $('account-user').textContent = '';
    authenticated = false;
    events = [];
    revision = null;
    render();
    document.querySelector('.workspace').hidden = true;
    $('account-dialog').close();
    await checkSession();
  } catch (error) { $('account-message').textContent = error.message; await handleAuthError(error); }
});
$('password-form').addEventListener('submit', async event => {
  event.preventDefault();
  if ($('new-password').value !== $('confirm-password').value) { $('account-message').textContent = '確認用パスワードが一致しません。'; return; }
  const button = event.submitter;
  button.disabled = true;
  try {
    await CalendarStore.request('password',{current:$('current-password').value,password:$('new-password').value});
    $('password-form').reset();
    $('account-message').textContent = 'パスワードを変更しました。他の端末は再ログインが必要です。';
  } catch (error) { $('account-message').textContent = error.message; await handleAuthError(error); }
  finally { button.disabled = false; }
});
function downloadEvents(items, name) {
  if (companionRole) throw new Error('専用アカウントでは出力できません。');
  const url = URL.createObjectURL(new Blob([JSON.stringify(items,null,2)],{type:'application/json'}));
  const anchor = element('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
}
function readLegacy() {
  const data = JSON.parse(localStorage.getItem(storageKey) || '[]');
  if (!Array.isArray(data)) throw new Error('旧データの形式が不正です。');
  return data.map(C.normalize);
}
$('legacy-export').addEventListener('click', () => {
  try { downloadEvents(readLegacy(),'calendar-legacy.json'); }
  catch { $('auth-error').textContent = '旧データを読み込めませんでした。以前利用していたURL・ブラウザーでお試しください。'; }
});
$('export-events').addEventListener('click', async () => {
  try {
    const result = await CalendarStore.request(companionPrototype ? 'export' : 'events');
    downloadEvents(result.events,`calendar-${C.dateKey(new Date())}.json`);
  } catch (error) { $('account-message').textContent = error.message; await handleAuthError(error); }
});
let importing = false;
async function importEvents(items) {
  if (importing) return;
  if (!Array.isArray(items)) throw new Error('予定の配列を含むJSONファイルを選択してください。');
  const normalized = items.map(C.normalize);
  if (!normalized.length) { $('account-message').textContent = '取り込む予定はありません。'; return; }
  if (!confirm(`${normalized.length}件をデータベースへ追加します。同じIDの予定は上書きせずスキップします。よろしいですか？`)) return;
  importing = true;
  $('account-dialog').inert = true;
  let added = 0;
  let skipped = 0;
  try {
    for (let index = 0; index < normalized.length; index += 10) {
      const result = await CalendarStore.request('import',{events:normalized.slice(index,index + 10)});
      added += result.added;
      skipped += result.skipped;
    }
    $('account-message').textContent = `${added}件を追加、${skipped}件は既存のためスキップしました。旧データは削除していません。`;
    await loadEvents(true);
  } catch (error) {
    $('account-message').textContent = `${added}件を追加済みです。${error.message} 同じファイルで再試行できます。`;
    await handleAuthError(error);
  } finally { importing = false; $('account-dialog').inert = false; }
}
$('import-local').addEventListener('click', async () => { try { await importEvents(readLegacy()); } catch (error) { $('account-message').textContent = error.message; } });
$('import-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 10485760) throw new Error('ファイルは10MB以下にしてください。');
    await importEvents(JSON.parse(await file.text()));
  } catch (error) { $('account-message').textContent = error.message; }
  finally { event.target.value = ''; }
});
checkSession();

async function companionStatus() {
  const result = await CalendarStore.request('companion-status');
  $('companion-status').textContent = result.account ? result.account.username + (Number(result.account.companion_enabled) ? '：有効' : '：解除済み') : '未作成';
  $('companion-form').hidden = !!result.account;
  $('companion-revoke').hidden = !result.account || !Number(result.account.companion_enabled);
  enableCompanion.hidden = !result.account || !!Number(result.account.companion_enabled);
  resetCompanion.hidden = !result.account;
  shiftGrantEnabled = result.shiftsEnabled === true;
  shiftGrant.hidden = !result.account || result.shiftsEnabled === null;
  shiftGrantStatus.textContent = shiftGrantEnabled ? '現在：許可' : '現在：許可していません';
  shiftGrantButton.textContent = shiftGrantEnabled ? 'バイト予定の許可を取り消す' : 'バイト予定の照合・登録を許可する';
}
$('account').addEventListener('click', async () => {
  if (companionPrototype && !companionRole) try { await companionStatus(); } catch (error) { $('account-message').textContent = error.message; }
});
shiftGrant.addEventListener('submit', async event => {
  event.preventDefault();
  if (shiftGrantButton.disabled || companionRole) return;
  const enabled = !shiftGrantEnabled;
  if (enabled && !confirm('専用アカウントに、対象のバイト予定の日付・早遅・時刻を確認して登録・修正する権限を許可しますか？')) return;
  shiftGrantButton.disabled = true;
  try {
    await CalendarStore.request('companion-shifts-permission', {enabled});
    await companionStatus();
    $('account-message').textContent = enabled ? 'バイト予定の照合・登録を許可しました。' : 'バイト予定の許可を取り消しました。';
  } catch (error) {
    $('account-message').textContent = error.message;
    await handleAuthError(error);
  } finally { shiftGrantButton.disabled = false; }
});
$('companion-form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    await CalendarStore.request('companion-create',{username:$('companion-name').value,password:$('companion-password').value});
    $('companion-form').reset();
    await companionStatus();
    $('account-message').textContent = '専用アカウントを作成しました。共有対象を選択してください。';
  } catch (error) { $('account-message').textContent = error.message; }
  finally { $('companion-password').value = ''; }
});
$('companion-revoke').addEventListener('click', async () => {
  if (!confirm('専用アクセスを解除します。ログイン中の専用セッションも次のリクエストで失効します。')) return;
  try { await CalendarStore.request('companion-revoke',{}); await companionStatus(); }
  catch (error) { $('account-message').textContent = error.message; }
});
enableCompanion.addEventListener('click', async () => {
  if (!confirm('専用アクセスを再開します。以前のログイン状態は復元されません。')) return;
  try {
    await CalendarStore.request('companion-enable',{});
    await companionStatus();
    $('account-message').textContent = '再開しました。専用アカウントで新しくログインしてください。';
  } catch (error) { $('account-message').textContent = error.message; await handleAuthError(error); }
});
resetCompanion.addEventListener('submit', async event => {
  event.preventDefault();
  if (!confirm('専用パスワードを再設定し、すべての専用ログインを失効させます。アクセスの停止・再開状態は変更しません。')) return;
  try {
    await CalendarStore.request('companion-password',{password:companionPassword.value});
    $('account-message').textContent = '専用パスワードを再設定しました。';
  } catch (error) { $('account-message').textContent = error.message; await handleAuthError(error); }
  finally { resetCompanion.reset(); }
});
$('sharing-load').addEventListener('click', async () => {
  try {
    const result = await CalendarStore.request('sharing');
    $('sharing-list').replaceChildren();
    for (const [kind,items] of [['event',result.events],['todo',result.todos]]) for (const item of items) {
      const label = element('label');
      const check = element('input');
      check.type = 'checkbox';
      check.checked = !!Number(item.shared);
      label.append(check,document.createTextNode(item.date + ' ' + (kind === 'event' ? '予定' : 'Todo') + ' ' + (item.title || 'タイトルなし') + (Number(item.creatorId) === 2 ? '（ちょうちん）' : '')));
      check.addEventListener('change', async () => {
        check.disabled = true;
        try { await CalendarStore.request('share',{kind,id:item.id,shared:check.checked}); }
        catch (error) { check.checked = !check.checked; $('account-message').textContent = error.message; }
        finally { check.disabled = false; }
      });
      $('sharing-list').append(label);
    }
  } catch (error) { $('account-message').textContent = error.message; }
});
