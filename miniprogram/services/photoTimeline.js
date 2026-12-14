const { sortEvents, formatTime } = require('../utils/events');
const { storyPhotoIds } = require('./storyLinks');

const STAGE_ORDER = ['幼年', '青年', '中年', '晚年', '年代待补'];

function lifeStage(age) {
  if (age === null || age === undefined || !Number.isFinite(age) || age < 0) return '年代待补';
  if (age <= 12) return '幼年';
  if (age <= 35) return '青年';
  if (age <= 59) return '中年';
  return '晚年';
}

function defaultFocus(meta) {
  const raw = meta || {};
  const clamp = (value, min, max, fallback) => {
    const num = Number(value);
    return Number.isFinite(num) ? Math.min(max, Math.max(min, num)) : fallback;
  };
  return {
    eyeX: clamp(raw.eyeX, 0.2, 0.8, 0.5),
    eyeY: clamp(raw.eyeY, 0.15, 0.7, 0.36),
    scale: clamp(raw.scale, 1, 2.4, 1)
  };
}

function buildPhotoAxis(state, metaMap = {}) {
  const person = (state && state.person) || {};
  const birthYear = Number(person.birthYear || String(person.birthDate || '').slice(0, 4)) || null;
  const confirmed = sortEvents((state && state.events || []).filter(e => e.status === 'confirmed'));
  const seen = new Set();
  const items = [];

  for (const event of confirmed) {
    const photoIds = storyPhotoIds(state, event);
    const year = event.time && Number.isInteger(event.time.startYear) ? event.time.startYear : null;
    for (const assetId of photoIds) {
      if (seen.has(assetId)) continue;
      seen.add(assetId);
      const custom = metaMap[assetId] || {};
      const resolvedYear = Number.isInteger(custom.year) ? custom.year : year;
      const age = resolvedYear && birthYear && resolvedYear >= birthYear ? resolvedYear - birthYear : null;
      const stage = lifeStage(age);
      items.push({
        assetId,
        eventId: event.id,
        title: custom.caption || event.title || '岁月照片',
        year: resolvedYear,
        yearLabel: resolvedYear ? resolvedYear + ' 年' : formatTime(event.time) || '年代待补',
        age,
        ageLabel: age !== null ? age + ' 岁' : '',
        stage,
        focus: defaultFocus(custom)
      });
    }
  }

  for (const [assetId, custom] of Object.entries(metaMap || {})) {
    if (seen.has(assetId) || !custom || !custom.standalone) continue;
    seen.add(assetId);
    const resolvedYear = Number.isInteger(custom.year) ? custom.year : null;
    const age = resolvedYear && birthYear && resolvedYear >= birthYear ? resolvedYear - birthYear : null;
    items.push({
      assetId,
      eventId: '',
      title: custom.caption || '人像照片',
      year: resolvedYear,
      yearLabel: resolvedYear ? resolvedYear + ' 年' : '年代待补',
      age,
      ageLabel: age !== null ? age + ' 岁' : '',
      stage: lifeStage(age),
      focus: defaultFocus(custom)
    });
  }

  items.sort((a, b) => {
    if (a.year === null && b.year !== null) return 1;
    if (b.year === null && a.year !== null) return -1;
    return (a.year || 0) - (b.year || 0);
  });

  const stages = STAGE_ORDER.map(name => ({
    name,
    items: items.filter(item => item.stage === name)
  })).filter(group => group.items.length);

  return { items, stages };
}

module.exports = { STAGE_ORDER, lifeStage, defaultFocus, buildPhotoAxis };
