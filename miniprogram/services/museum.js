const { sortEvents, formatTime } = require('../utils/events');
const { storyPhotoIds, storyRecordIds } = require('./storyLinks');
const { voiceSources } = require('./guidance');

function storyVoicePaths(state, event) {
  const ids = new Set(storyRecordIds(event));
  const records = state.records || [];
  records.filter(r => ids.has(r.id) && r.guidance).forEach(r =>
    (r.guidance.messages || []).forEach(m => voiceSources(m).forEach(id => ids.add(id)))
  );
  return records.filter(r => ids.has(r.id) && r.audioPath).map(r => r.audioPath);
}

function splitTimelineDate(time, yearLabel) {
  const year = time && time.startYear;
  if (time && !time.approximate) {
    if (time.precision === 'day' && time.month && time.day) {
      return {
        datePrimary: String(time.month).padStart(2, '0') + '.' + String(time.day).padStart(2, '0'),
        dateSecondary: year ? year + '年' : ''
      };
    }
    if (time.precision === 'month' && time.month) {
      return { datePrimary: time.month + '月', dateSecondary: year ? year + '年' : '' };
    }
    if (time.precision === 'year' && year) {
      return { datePrimary: String(year), dateSecondary: '' };
    }
  }
  return { datePrimary: yearLabel || '待补充', dateSecondary: '' };
}

function timeline(state) { return familyTimeline([state]); }
function familyTimeline(states) {
  const stories = states.flatMap(state => state.events.filter(e => e.status === 'confirmed').map(e => {
    const { person } = state, year = e.time.startYear;
    const birth = Number(person.birthYear || (person.birthDate || '').slice(0, 4));
    const exact = ['day', 'month', 'year'].includes(e.time.precision) && !e.time.approximate;
    const yearLabel = formatTime(e.time);
    const peopleList = (e.people || []).filter(Boolean);
    const voicePaths = storyVoicePaths(state, e);
    return { id: e.id, personId: person.id, personName: person.name, key: person.id + '/' + e.id,
      title: e.title, summary: e.summary, time: e.time, year: yearLabel,
      type: e.type || '', location: e.location || '', isMilestone: !!e.isMilestone,
      ...splitTimelineDate(e.time, yearLabel),
      age: exact && birth && year >= birth ? year - birth + ' 岁' : '',
      people: peopleList.join('、'), peopleList, photos: storyPhotoIds(state, e).slice(0, 4),
      voicePaths, hasVoice: voicePaths.length > 0,
      undated: !year };
  }));
  let previous;
  const rows = sortEvents(stories).map(c => {
    const group = c.undated ? '年份待补充' : Math.floor(c.time.startYear / 10) * 10 + ' 年代';
    const heading = group !== previous ? group : '';
    previous = group;
    return { ...c, heading };
  });
  return rows.map((row, index) => ({
    ...row,
    firstInGroup: !!row.heading || index === 0,
    lastInGroup: index === rows.length - 1 || !!rows[index + 1].heading
  }));
}
function featured(people, anniversaries, events, date = new Date()) {
  const dates = new Map();
  for (let days = 0; days <= 7; days++) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
    dates.set(String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'), {
      days,
      year: d.getFullYear(),
      when: days === 0 ? '今天' : days === 1 ? '明天' : d.getMonth() + 1 + ' 月 ' + d.getDate() + ' 日'
    });
  }
  const upcoming = [];
  for (const p of people) {
    const details = p.person || p,
      birth = details.birthDate || '';
    if (details.deceased || !/^\d{4}-\d{2}-\d{2}$/.test(birth)) continue;
    const d = dates.get(birth.slice(5));
    if (d)
      upcoming.push({
        ...d,
        title: d.when + '是' + p.name + (d.year - Number(birth.slice(0, 4))) + ' 岁生日',
        personId: p.id
      });
  }
  for (const ann of anniversaries || []) {
    const d = dates.get(String(ann.date || '').slice(-5));
    if (d && people.some((p) => p.id === ann.personId))
      upcoming.push({ ...d, title: d.when + '是' + ann.title, personId: ann.personId });
  }
  if (upcoming.length) return upcoming.sort((a, b) => a.days - b.days)[0];
  const past = events.find(
    (e) =>
      e.status === 'confirmed' &&
      e.time.precision === 'day' &&
      e.time.startYear < date.getFullYear() &&
      e.time.month === date.getMonth() + 1 &&
      e.time.day === date.getDate()
  );
  if (past) return { title: past.time.startYear + ' 年的今天：' + past.title, eventId: past.id };
  return {
    title: [
      '春日安好，愿家人常相伴。',
      '夏日安好，愿家人常相伴。',
      '秋日安好，愿家人常相伴。',
      '冬日安好，愿家人常相伴。'
    ][Math.floor(((date.getMonth() + 10) % 12) / 3)]
  };
}
module.exports = { timeline, familyTimeline, featured };
