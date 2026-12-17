const CalendarCore = (() => {
  const dateKey = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const parseDate = key => new Date(`${key}T12:00:00`);
  const shiftDate = (key, offset) => { const date = parseDate(key); date.setDate(date.getDate() + offset); return dateKey(date); };
  function shiftMonth(key, offset) {
    const date = parseDate(key);
    const target = new Date(date.getFullYear(),date.getMonth() + offset,1);
    target.setDate(Math.min(date.getDate(),new Date(target.getFullYear(),target.getMonth() + 1,0).getDate()));
    const result = dateKey(target);
    return result < '1900-01-01' ? '1900-01-01' : result > '2100-12-31' ? '2100-12-31' : result;
  }
  function monthStartKey(year, month) {
    if (!Number.isInteger(year) || year < 1900 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) return null;
    return `${year}-${String(month).padStart(2, '0')}-01`;
  }
  function monthSwipeOffset(dx, dy) {
    if (Math.abs(dx) < 50 || Math.abs(dx) < 1.5 * Math.abs(dy)) return 0;
    return dx < 0 ? 1 : -1;
  }
  const validDate = key => typeof key === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(key) && key >= '1900-01-01' && key <= '2100-12-31' && dateKey(parseDate(key)) === key;
  const validTime = time => typeof time === 'string' && (time === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(time));
  const validUrl = value => { try { return ['http:', 'https:'].includes(new URL(value).protocol); } catch { return false; } };
  function normalize(event) {
    if (!event || typeof event.id !== 'string' || !event.id || typeof event.title !== 'string' || typeof event.note !== 'string') throw new Error('予定データが不正です');
    const item = {...event, endDate:event.endDate ?? event.date, endTime:event.endTime ?? '', color:event.color ?? '#00bdd2', links:event.links ?? []};
    if (!validDate(item.date) || !validDate(item.endDate) || item.endDate < item.date || !validTime(item.time) || !validTime(item.endTime) || !/^#[0-9a-f]{6}$/i.test(item.color)) throw new Error('日付・時刻・色が不正です');
    if ((!item.time && item.endTime) || (item.time && item.endTime && item.endDate === item.date && item.endTime < item.time)) throw new Error('終了時刻は開始時刻以降にしてください');
    if (!Array.isArray(item.links) || !item.links.every(link => link && typeof link.label === 'string' && typeof link.url === 'string' && validUrl(link.url))) throw new Error('URLが不正です');
    return item;
  }
  const covers = (event, date) => event.date <= date && event.endDate >= date;
  const compare = (a, b) => a.time.localeCompare(b.time) || a.date.localeCompare(b.date) || a.title.localeCompare(b.title, 'ja') || a.id.localeCompare(b.id);
  function compareAgenda(a, b, day) {
    const group = event => !event.time ? 0 : event.date < day ? 1 : 2;
    const rank = group(a) - group(b);
    if (rank) return rank;
    if (a.time && a.date < day && b.date < day) return a.date.localeCompare(b.date) || compare(a,b);
    return compare(a,b);
  }
  function monthWeeks(year, month) {
    const first = new Date(year, month, 1);
    let cursor = shiftDate(dateKey(first), -first.getDay());
    const last = dateKey(new Date(year, month + 1, 0));
    const result = [];
    while (cursor <= last) { result.push(Array.from({length:7}, (_, index) => shiftDate(cursor, index))); cursor = shiftDate(cursor, 7); }
    return result;
  }
  function weekLayout(events, dates) {
    const segments = events.filter(event => event.date <= dates[6] && event.endDate >= dates[0]).map(event => ({event, start:Math.max(0, dates.findIndex(date => date >= event.date)), end:dates.findLastIndex(date => date <= event.endDate)}));
    segments.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start) || compare(a.event,b.event));
    const lanes = [];
    for (const segment of segments) {
      let lane = lanes.findIndex(end => end < segment.start);
      if (lane < 0) lane = lanes.length;
      lanes[lane] = segment.end;
      segment.lane = lane;
    }
    return {segments, lanes:lanes.length};
  }
  function foreground(hex) {
    const channels = hex.slice(1).match(/../g).map(value => parseInt(value,16) / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
    return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722 > .179 ? '#111820' : '#ffffff';
  }
  function indentText(value, start, end, outdent = false) {
    if (start === end && !outdent) return {value:value.slice(0,start) + '  ' + value.slice(end), start:start + 2, end:start + 2};
    const from = value.lastIndexOf('\n', start - 1) + 1;
    const chunk = value.slice(from, end);
    const lines = chunk.split('\n');
    let firstDelta = 0;
    let delta = 0;
    const changed = lines.map((line,index) => {
      if (index === lines.length - 1 && !line && end > start) return line;
      const removed = outdent ? (line.match(/^( {1,2}|\t)/)?.[0].length || 0) : 0;
      const difference = outdent ? -removed : 2;
      if (index === 0) firstDelta = difference;
      delta += difference;
      return outdent ? line.slice(removed) : '  ' + line;
    }).join('\n');
    return {value:value.slice(0,from) + changed + value.slice(end), start:Math.max(from,start + firstDelta), end:Math.max(from,end + delta)};
  }
  return {dateKey, parseDate, shiftDate, shiftMonth, monthStartKey, monthSwipeOffset, validDate, validUrl, normalize, covers, compare, compareAgenda, monthWeeks, weekLayout, foreground, indentText};
})();
if (typeof module !== 'undefined') module.exports = CalendarCore;
