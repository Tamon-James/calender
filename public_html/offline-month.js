window.CalendarOfflineMonth = (() => {
  const C = CalendarCore;
  const $ = id => document.getElementById(id);
  const workspace = document.querySelector('.workspace');
  const phone = matchMedia('(max-width:760px)');
  const today = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0,10);
  let data,events = [],selected = today(),shownDay = selected,view = C.parseDate(selected);
  let announced = false,expanded = false;
  const covered = date => date >= data.start && date <= data.end;
  const visible = date => covered(date) ? events.filter(item => C.covers(item,date)) : [];

  function node(tag,cls,text) {
    const result = document.createElement(tag);
    result.className = cls;
    if (text !== undefined) result.textContent = text;
    return result;
  }

  function notice(message) {
    if (announced || document.hidden) return;
    announced = true;
    const toast = $('offline-toast');
    toast.hidden = false;
    toast.textContent = message;
    setTimeout(() => { toast.hidden = true; toast.textContent = ''; },4000);
  }

  function timeDescription(item) {
    if (!item.time) return '終日';
    if (item.date === item.endDate) return item.time + (item.endTime ? '–' + item.endTime : '');
    return item.date.slice(5).replace('-','/') + ' ' + item.time + ' ～ ' + item.endDate.slice(5).replace('-','/') + (item.endTime ? ' ' + item.endTime : '');
  }

  function agenda() {
    const present = covered(selected);
    const todos = $('offline-todos');
    const list = $('offline-events');
    $('selected-title').textContent = C.parseDate(selected).toLocaleDateString('ja-JP',{month:'long',day:'numeric',weekday:'short'});
    $('offline-day-status').hidden = present;
    $('day-todo-section').hidden = !present || (phone.matches && !expanded);
    $('toggle-day-todo').hidden = !present || !phone.matches;
    $('toggle-day-todo').textContent = expanded ? 'Todoを閉じる' : 'Todoを開く';
    $('toggle-day-todo').setAttribute('aria-expanded',String(expanded));
    document.querySelector('.day-section-title').hidden = !present;
    list.replaceChildren();
    todos.replaceChildren();
    if (!present) return;
    for (const item of visible(selected).sort(C.compare)) {
      const article = node('article','agenda-event');
      const entry = node('div','event-open');
      entry.append(node('time','',timeDescription(item)),node('strong','',item.title || 'タイトルなし'));
      article.append(entry);
      if (item.date !== item.endDate) article.append(node('p','event-dates',item.date + ' ～ ' + item.endDate));
      list.append(article);
    }
    for (const item of data.todos.filter(item => item.date === selected)) {
      todos.append(node('p','',(item.done ? '完了：' : '未完了：') + item.title));
    }
    if (!list.childElementCount) list.append(node('p','empty','予定なし'));
    if (!todos.childElementCount) todos.append(node('p','empty','Todoなし'));
  }

  function selectDate(date) {
    selected = date;
    workspace.classList.add('agenda-open');
    document.querySelector('.day-content').scrollTop = 0;
    for (const cell of $('weeks').querySelectorAll('.date-cell')) {
      const active = cell.dataset.date === date;
      cell.classList.toggle('selected',active);
      cell.setAttribute('aria-pressed',String(active));
      cell.tabIndex = active ? 0 : -1;
    }
    agenda();
    $('weeks').querySelector('.selected')?.scrollIntoView({block:'nearest'});
  }

  function render() {
    const restoreFocus = $('weeks').contains(document.activeElement);
    const year = view.getFullYear(),month = view.getMonth();
    const weeks = C.monthWeeks(year,month);
    const clipped = events.map(item => ({
      ...item,
      date:item.date < data.start ? data.start : item.date,
      endDate:item.endDate > data.end ? data.end : item.endDate
    }));
    $('month-title').textContent = year + '年 ' + (month + 1) + '月';
    $('prev').disabled = year === 1900 && month === 0;
    $('next').disabled = year === 2100 && month === 11;
    $('weeks').replaceChildren();
    $('weeks').style.setProperty('--week-count',weeks.length);
    for (const dates of weeks) {
      const week = node('div','week');
      const {segments,lanes} = C.weekLayout(clipped,dates);
      week.style.setProperty('--lanes',Math.max(1,lanes));
      const rowSizes = Array.from({length:Math.max(1,lanes)},(_,lane) => segments.some(segment => segment.lane === lane && segment.event.time && segment.start === segment.end) ? '44px' : 'var(--slot)');
      week.style.gridTemplateRows = '29px ' + rowSizes.join(' ') + ' minmax(8px,1fr)';
      dates.forEach((date,index) => {
        const day = C.parseDate(date);
        const cell = node('button','date-cell');
        cell.dataset.date = date;
        if (day.getMonth() !== month) cell.classList.add('outside');
        if (index === 0 || index === 6) cell.classList.add(index ? 'saturday' : 'sunday');
        if (!covered(date)) { cell.classList.add('not-synced'); cell.title = '未同期'; }
        if (date === selected) cell.classList.add('selected');
        if (date === shownDay) { cell.classList.add('is-today'); cell.setAttribute('aria-current','date'); }
        cell.tabIndex = date === selected ? 0 : -1;
        cell.style.gridColumn = index + 1;
        cell.disabled = !C.validDate(date);
        cell.setAttribute('aria-pressed',String(date === selected));
        cell.setAttribute('aria-label',date + '、' + (covered(date) ? '予定' + visible(date).length + '件' : '未同期'));
        const more = node('span','mobile-more');
        more.hidden = true;
        cell.append(node('span','date-number',day.getDate()),more);
        cell.addEventListener('click',() => selectDate(date));
        week.append(cell);
      });
      for (const {event,start,end,lane} of segments) {
        const item = events[event.id];
        const bar = node('button','event-bar');
        Object.assign(bar.dataset,{start,end,lane});
        bar.tabIndex = -1;
        bar.style.gridColumn = (start + 1) + ' / ' + (end + 2);
        bar.style.gridRow = lane + 2;
        const title = item.title || 'タイトルなし';
        bar.title = title + '、' + item.date + (item.date === item.endDate ? '' : ' ～ ' + item.endDate) + '、' + timeDescription(item);
        bar.setAttribute('aria-label',bar.title);
        if (item.date < dates[0]) bar.classList.add('continues-before');
        if (item.endDate > dates[6]) bar.classList.add('continues-after');
        if (item.time && item.title.trim()) {
          if (start === end) bar.classList.add('timed-single');
          const time = node('time','',item.date < dates[0] ? '継続' : item.time);
          if (item.endTime && item.date === item.endDate) time.append(node('span','end-time','–' + item.endTime));
          bar.append(time);
        }
        bar.append(node('span','',title));
        bar.addEventListener('click',event => {
          const bounds = week.getBoundingClientRect();
          const day = event.detail ? Math.floor(7 * (event.clientX - bounds.left) / bounds.width) : start;
          selectDate(dates[Math.max(start,Math.min(end,day))]);
        });
        week.append(bar);
      }
      $('weeks').append(week);
    }
    agenda();
    fitMobileWeeks();
    if (restoreFocus) $('weeks').querySelector('.selected')?.focus({preventScroll:true});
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
        bar.hidden = phone.matches && Number(bar.dataset.lane) >= capacity;
        if (bar.hidden) for (let index = Number(bar.dataset.start); index <= Number(bar.dataset.end); index++) counts[index]++;
      });
      week.querySelectorAll('.mobile-more').forEach((more,index) => {
        more.hidden = !phone.matches || !counts[index];
        more.textContent = `+${counts[index]}`;
      });
    });
  }
  function showMonth(year,month) {
    const date = C.monthStartKey(year,month);
    if (!date || !data) return;
    const prefix = date.slice(0,7);
    selected = today().startsWith(prefix) ? today() : data.start.startsWith(prefix) ? data.start : date;
    view = C.parseDate(selected);
    $('weeks').scrollTop = 0;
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
    if (!phone.matches || event.touches.length !== 1) return;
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
    if (!start || !phone.matches || event.touches.length !== 0) return;
    const touch = Array.from(event.changedTouches).find(touch => touch.identifier === start.identifier);
    if (!touch) return;
    const offset = C.monthSwipeOffset(touch.clientX - start.clientX, touch.clientY - start.clientY);
    if (!offset) return;
    if (event.cancelable) event.preventDefault();
    turnMonth(offset);
  }, {passive:false});
  $('today').addEventListener('click',() => {
    selected = today();
    view = C.parseDate(selected);
    render();
    selectDate(selected);
  });
  $('weeks').addEventListener('keydown',event => {
    const offsets = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7};
    if (!event.target.matches('.date-cell') || !(event.key in offsets)) return;
    event.preventDefault();
    const next = event.shiftKey && ['ArrowLeft','ArrowRight'].includes(event.key)
      ? C.shiftMonth(selected,offsets[event.key]) : C.shiftDate(selected,offsets[event.key]);
    if (!C.validDate(next)) return;
    if (!$('weeks').querySelector('[data-date="' + next + '"]')) {
      selected = next;
      view = C.parseDate(next);
      render();
    }
    selectDate(next);
    $('weeks').querySelector('.selected').focus();
  });
  $('toggle-day-todo').addEventListener('click',() => { expanded = !expanded; agenda(); });
  $('close-agenda').addEventListener('click',() => workspace.classList.remove('agenda-open'));
  document.addEventListener('keydown',event => {
    if (!data || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing || document.querySelector('dialog[open]')) return;
    if (event.key === '?') $('keyboard-help').showModal();
    if (event.key.toLowerCase() === 't') $('today').click();
  });
  $('show-keyboard-help').addEventListener('click',() => $('keyboard-help').showModal());
  $('close-keyboard-help').addEventListener('click',() => $('keyboard-help').close());
  $('account').addEventListener('click',() => $('offline-details').showModal());
  $('close-offline-details').addEventListener('click',() => $('offline-details').close());
  new ResizeObserver(fitMobileWeeks).observe($('weeks'));
  phone.addEventListener('change',() => { if (data) render(); });

  return (saved,sync) => {
    data = saved;
    workspace.hidden = !saved;
    $('offline-empty').hidden = Boolean(saved);
    if (!saved) {
      events = [];
      $('weeks').replaceChildren();
      $('offline-todos').replaceChildren();
      $('offline-events').replaceChildren();
      $('offline-info').textContent = $('offline-coverage').textContent = $('offline-toast').textContent = '';
      $('offline-toast').hidden = true;
      $('month-picker').close();
      $('keyboard-help').close();
      $('offline-details').close();
      return;
    }
    if (selected === shownDay && shownDay !== today()) {
      selected = today();
      view = C.parseDate(selected);
    }
    shownDay = today();
    events = saved.events.map((item,index) => ({...item,id:String(index)}));
    $('offline-info').textContent = '最終同期：' + sync + '（日本時間）';
    $('offline-coverage').textContent = '保存範囲：' + saved.start + ' ～ ' + saved.end;
    render();
    notice('オフライン（閲覧専用）　最終同期：' + sync + '（日本時間）' + (covered(today()) ? '' : '。今日は保存範囲外のため未同期です。'));
  };
})();
