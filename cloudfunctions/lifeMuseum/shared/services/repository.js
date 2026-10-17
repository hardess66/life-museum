const { validateEvent, emptyTime } = require('../utils/events');
const { topicFor, userText, MAX_MESSAGES, MAX_VOICE_SOURCES, voiceSources } = require('./guidance');
const KEY = 'life-museum.snapshot.v1';
const clone = x => JSON.parse(JSON.stringify(x));
const uid = prefix => prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
const defaultUid = uid;
function error(code, message) { const e = new Error(message); e.code = code; throw e; }
function initial() { return { schemaVersion: 1, person: null, records: [], batches: [], events: [], museum: null }; }
function createRepository(storage, options = {}) {
  const uid = options.uid || defaultUid;
  function read() {
    let value;
    try { value = storage.getStorageSync(KEY); } catch (e) { error('STORAGE_READ', '无法读取本地数据，请检查设备存储后重试'); }
    if (value === '' || value === undefined || value === null) return initial();
    if (!value || value.schemaVersion !== 1 || !['records', 'batches', 'events'].every(k => Array.isArray(value[k]))) error('STORAGE_SCHEMA', '本地数据版本不兼容或损坏，请勿清除数据，联系开发者');
    return clone(value);
  }
  function transaction(change) {
    const state = read();
    const result = change(state);
    try { storage.setStorageSync(KEY, state); } catch (e) { error('STORAGE_WRITE', '保存失败，设备存储可能不足。内容尚未保存，请释放空间后重试'); }
    return clone(result === undefined ? state : result);
  }
  const recordIn = (s, id) => { const r = s.records.find(x => x.id === id); if (!r) error('NOT_FOUND', '记录不存在'); return r; };
  const batchIn = (s, id) => { const b = s.batches.find(x => x.id === id); if (!b) error('NOT_FOUND', '整理批次不存在'); return b; };
  function validateVoiceSources(s, parent, ids) {
    if (!Array.isArray(ids) || ids.length > MAX_VOICE_SOURCES || new Set(ids).size !== ids.length) error('VALIDATION_ERROR', '每条回答最多关联 10 段原声，请先发送当前回答');
    ids.forEach(id => {
      const source = recordIn(s, id);
      if (source.personId !== parent.personId || source.sourceType !== 'voice' || !source.audioPath || !source.originalTranscript || !source.guidanceParent || source.guidanceParent.recordId !== parent.id) error('STALE_INPUT', '原声不属于当前对话，请重新打开后继续');
    });
  }
  function assertCurrent(s, b) {
    const r = recordIn(s, b.recordId);
    if (r.inputVersion !== b.inputVersion || r.currentText !== b.inputTextSnapshot) error('STALE_INPUT', '内容已修改，请重新提取');
    return r;
  }
  function refreshStatus(s, r) {
    const current = s.batches.filter(b => b.recordId === r.id && b.inputVersion === r.inputVersion);
    if (current.some(b => !b.confirmedAt)) r.status = 'pending';
    else if (s.events.some(e => e.recordId === r.id && e.status === 'confirmed') && current.some(b => b.confirmedAt)) r.status = 'organized';
    else r.status = r.savedAt ? 'saved' : 'draft';
  }
  function ensureMuseum(s, name) {
    if (!s.person) error('NO_PERSON', '请先建立人物档案');
    if (!s.museum) s.museum = { id: uid('museum'), personId: s.person.id, name: (name || s.person.name + '的人生博物馆').trim(), description: '把普通日子，珍藏成一生。', createdAt: Date.now() };
    return s.museum;
  }
  return {
    read,
    savePerson(data) {
      return transaction(s => {
        const name = String(data.name || '').trim();
        if (!name || name.length > 30) error('VALIDATION_ERROR', '请输入 1–30 字的姓名或称谓');
        const birthYear = data.birthYear === '' || data.birthYear === null || data.birthYear === undefined ? null : Number(data.birthYear);
        if (birthYear !== null && (!Number.isInteger(birthYear) || birthYear < 1 || birthYear > new Date().getFullYear())) error('VALIDATION_ERROR', '请填写有效出生年份，也可以留空');
        if (String(data.bio || '').length > 300) error('VALIDATION_ERROR', '简介最多 300 字');
        s.person = Object.assign({}, s.person || { id: uid('person'), createdAt: Date.now() }, { name, birthYear, bio: String(data.bio || ''), updatedAt: Date.now() });
        return s.person;
      });
    },
    createRecord(sourceType, guidanceParentId) {
      return transaction(s => {
        if (!s.person) error('NO_PERSON', '请先建立人物档案');
        if (!['text', 'voice'].includes(sourceType)) error('VALIDATION_ERROR', '记录类型不正确');
        const r = { id: uid('record'), personId: s.person.id, sourceType, title: '', originalText: null, originalTranscript: null, currentText: '', inputVersion: 1, audioPath: null, audioDuration: 0, status: 'draft', isExample: false, createdAt: Date.now(), updatedAt: Date.now(), savedAt: null };
        if (guidanceParentId) {
          const parent = recordIn(s, guidanceParentId);
          if (sourceType !== 'voice' || !parent.guidance || parent.personId !== r.personId) error('VALIDATION_ERROR', '语音回答所属的对话不正确');
          r.guidanceParent = { recordId: parent.id, version: parent.guidance.version };
        }
        s.records.unshift(r); return r;
      });
    },
    createGuidedRecord(topicId) {
      return transaction(s => {
        if (!s.person) error('NO_PERSON', '请先建立人物档案');
        const topic = topicFor(topicId), now = Date.now();
        const r = { id: uid('record'), personId: s.person.id, sourceType: 'text', title: topic.label + '里的记忆', originalText: null, originalTranscript: null, currentText: '', inputVersion: 1, audioPath: null, audioDuration: 0, status: 'draft', isExample: false, createdAt: now, updatedAt: now, savedAt: null,
          guidance: { topic: topic.id, version: 1, smart: false, draft: '', messages: [{ id: uid('message'), role: 'assistant', content: topic.opening, kind: 'basic' }] } };
        s.records.unshift(r); return r;
      });
    },
    saveGuidedDraft(id, text, sourceRecordIds) {
      return transaction(s => {
        const r = recordIn(s, id);
        if (!r.guidance || typeof text !== 'string' || text.length > 10000) error('VALIDATION_ERROR', '回答最多 10000 字');
        const sources = text.trim() ? (sourceRecordIds === undefined ? r.guidance.draftSourceRecordIds || [] : sourceRecordIds) : [];
        validateVoiceSources(s, r, sources);
        r.guidance.draft = text; r.guidance.draftSourceRecordIds = sources.slice(); r.updatedAt = Date.now(); return r;
      });
    },
    setGuidedSmart(id, enabled) {
      return transaction(s => { const r = recordIn(s, id); if (!r.guidance || typeof enabled !== 'boolean') error('VALIDATION_ERROR', '引导设置不正确'); r.guidance.smart = enabled; return r; });
    },
    appendGuidedAnswer(id, text, version, sourceRecordId) {
      return transaction(s => {
        const r = recordIn(s, id), g = r.guidance;
        if (!g) error('VALIDATION_ERROR', '这不是一条引导记录');
        if (sourceRecordId && !Array.isArray(sourceRecordId) && g.messages.some(m => voiceSources(m).includes(sourceRecordId))) return r;
        if (g.version !== version) error('STALE_INPUT', '对话已变化，请重新打开后继续');
        if (typeof text !== 'string' || !text.trim()) error('EMPTY_RECORD', '先讲一句你想留下的话');
        if (g.messages.length >= MAX_MESSAGES) error('TEXT_TOO_LONG', '这一段聊得很充实了，请先整理，或另开一段故事');
        const sources = Array.isArray(sourceRecordId) ? sourceRecordId : sourceRecordId ? null : g.draftSourceRecordIds || [];
        if (sources) {
          validateVoiceSources(s, r, sources);
          if (sources.length && g.messages.some(m => voiceSources(m).some(source => sources.includes(source)))) error('STALE_INPUT', '这段原声已加入对话，请重新打开后继续');
        } else if (sourceRecordId) {
          const source = recordIn(s, sourceRecordId);
          if (source.personId !== r.personId || source.sourceType !== 'voice' || !source.audioPath || source.currentText !== text) error('STALE_INPUT', '原声或转写已变化，请核对后再加入回答');
        }
        const answer = { id: uid('message'), role: 'user', content: text.trim() };
        if (sources && sources.length) answer.sourceRecordIds = sources.slice();
        else if (sourceRecordId && !Array.isArray(sourceRecordId)) answer.sourceRecordId = sourceRecordId;
        const combined = userText(g.messages.concat(answer));
        if (combined.length > 10000) error('TEXT_TOO_LONG', '这段讲述已接近 10000 字，请先整理，再另开一段故事');
        g.messages.push(answer); g.version++; g.draft = ''; g.draftSourceRecordIds = [];
        r.currentText = combined; r.inputVersion++; r.originalText = r.originalText === null ? answer.content : r.originalText;
        r.savedAt = r.savedAt || Date.now(); r.updatedAt = Date.now(); refreshStatus(s, r); return r;
      });
    },
    appendGuidedQuestion(id, question, version, kind) {
      return transaction(s => {
        const r = recordIn(s, id), g = r.guidance;
        if (!g || g.version !== version) error('STALE_INPUT', '对话已变化，未加入过期的追问');
        if (typeof question !== 'string' || !question.trim() || question.length > 240 || !['basic', 'ai'].includes(kind)) error('VALIDATION_ERROR', '追问内容不正确');
        if (g.messages.length >= MAX_MESSAGES) error('TEXT_TOO_LONG', '请先整理这一段故事，再开始新的讲述');
        g.messages.push({ id: uid('message'), role: 'assistant', content: question.trim(), kind }); g.version++; r.updatedAt = Date.now(); return r;
      });
    },
    saveRecord(id, patch, explicit) {
      return transaction(s => {
        const r = recordIn(s, id);
        const text = patch.currentText === undefined ? r.currentText : patch.currentText;
        const title = patch.title === undefined ? r.title : patch.title;
        if (typeof text !== 'string' || text.length > 10000 || typeof title !== 'string' || title.length > 100) error('VALIDATION_ERROR', '正文最多 10000 字，标题最多 100 字');
        if (explicit && !text.trim() && !r.audioPath) error('EMPTY_RECORD', '先写下一段往事，或录一段声音');
        if (text !== r.currentText) { r.currentText = text; r.inputVersion += 1; }
        r.title = title;
        if (explicit) {
          r.savedAt = r.savedAt || Date.now();
          if (r.sourceType === 'text' && r.originalText === null && text.trim()) r.originalText = text;
        }
        r.updatedAt = Date.now(); refreshStatus(s, r); return r;
      });
    },
    attachAudio(id, audioPath, duration, assetId) {
      return transaction(s => {
        const r = recordIn(s, id);
        if (r.sourceType !== 'voice' || r.audioPath) error('AUDIO_EXISTS', '重新录制会创建另一条记录，以保留已有原声');
        if (typeof audioPath !== 'string' || !Number.isFinite(duration) || duration < 500 || duration > 180000) error('EMPTY_AUDIO', '录音请控制在 0.5 秒至 3 分钟');
        r.audioPath = audioPath; if (assetId) r.audioAssetId = assetId; r.audioDuration = duration; r.savedAt = Date.now(); r.status = 'saved'; r.updatedAt = Date.now(); return r;
      });
    },
    applyTranscript(id, text, audioPath, inputVersion) {
      return transaction(s => {
        const r = recordIn(s, id);
        if (r.sourceType !== 'voice' || !audioPath || r.audioPath !== audioPath || r.inputVersion !== inputVersion) error('STALE_INPUT', '记录已变化，未覆盖当前内容');
        if (typeof text !== 'string' || !text.trim()) error('EMPTY_TRANSCRIPT', '没有识别到有效语音，请回听后重试');
        if (text.length > 10000) error('TEXT_TOO_LONG', '转写超过 10000 字，请使用较短的录音');
        if (r.originalTranscript !== null) error('TRANSCRIPT_EXISTS', '已有原始转写，请直接编辑当前文本');
        r.originalTranscript = text; r.originalText = text; r.currentText = text; r.inputVersion += 1; r.updatedAt = Date.now(); refreshStatus(s, r); return r;
      });
    },
    storeBatch(id, inputVersion, inputTextSnapshot, events, isExample) {
      return transaction(s => {
        const r = recordIn(s, id);
        if (r.inputVersion !== inputVersion || r.currentText !== inputTextSnapshot) error('STALE_INPUT', '内容已修改，请重新提取');
        if (!inputTextSnapshot.trim() || !Array.isArray(events) || events.length > 30) error('VALIDATION_ERROR', '整理结果格式不正确');
        events.forEach(e => validateEvent(e, inputTextSnapshot));
        const b = { id: uid('batch'), recordId: id, inputVersion, inputTextSnapshot, isExample: !!isExample, createdAt: Date.now(), confirmedAt: null, candidates: events.map(e => Object.assign(clone(e), { id: uid('candidate'), selected: true, status: 'pending' })) };
        s.batches.push(b); refreshStatus(s, r); return b;
      });
    },
    saveCandidates(batchId, candidates) {
      return transaction(s => {
        const b = batchIn(s, batchId); assertCurrent(s, b);
        if (b.confirmedAt) error('ALREADY_CONFIRMED', '这批节点已经处理');
        if (!Array.isArray(candidates) || candidates.length > 30) error('VALIDATION_ERROR', '最多 30 个候选节点');
        const ids = new Set();
        b.candidates = candidates.map(c => {
          if (typeof c.id !== 'string' || !c.id || ids.has(c.id)) error('VALIDATION_ERROR', '候选标识重复'); ids.add(c.id);
          return Object.assign(clone(c), { selected: c.selected !== false, status: 'pending' });
        }); return b;
      });
    },
    confirmBatch(batchId, replaceExisting) {
      return transaction(s => {
        const b = batchIn(s, batchId);
        if (b.confirmedAt) return s.events.filter(e => e.batchId === b.id && e.status === 'confirmed');
        const r = assertCurrent(s, b);
        const selected = b.candidates.filter(c => c.selected);
        if (!selected.length) error('EMPTY_SELECTION', '请至少选择一个节点，或稍后整理');
        selected.forEach(c => validateEvent(c, b.inputTextSnapshot));
        const old = s.events.filter(e => e.recordId === r.id && e.status === 'confirmed' && e.batchId !== b.id);
        if (old.length && !replaceExisting && !b.restore) error('REPLACE_REQUIRED', '这条记录已有入馆节点，请确认是否替换');
        const active = s.events.filter(e => e.status === 'confirmed').length;
        if (active - (b.restore ? 0 : old.length) + selected.length > 100) error('NODE_LIMIT', '每位成员最多 100 个有效节点。当前已有 ' + active + ' 个，请减少本次选择或先整理已有节点');
        const museum = ensureMuseum(s);
        if (!b.restore) old.forEach(e => { e.status = 'withdrawn'; e.updatedAt = Date.now(); });
        const created = [];
        b.candidates.forEach(c => {
          c.status = c.selected ? 'confirmed' : 'ignored';
          if (!c.selected) return;
          const existing = s.events.find(e => e.batchId === b.id && e.candidateId === c.id);
          if (existing) return;
          const e = Object.assign(clone(c), { id: uid('event'), candidateId: c.id, personId: r.personId, museumId: museum.id, recordId: r.id, batchId: b.id, status: 'confirmed', isExample: r.isExample || b.isExample, confirmedAt: Date.now(), updatedAt: Date.now() });
          delete e.selected; s.events.push(e); created.push(e);
        });
        b.confirmedAt = Date.now(); refreshStatus(s, r); return created;
      });
    },
    createMuseum(name) { return transaction(s => { if (!String(name || '').trim() || name.length > 60) error('VALIDATION_ERROR', '馆名请填写 1–60 字'); return ensureMuseum(s, name); }); },
    updateEvent(id, fields) {
      return transaction(s => {
        const e = s.events.find(x => x.id === id); if (!e || e.status !== 'confirmed') error('NOT_FOUND', '节点已撤回或不存在');
        const b = batchIn(s, e.batchId);
        const updated = Object.assign({}, e);
        ['title', 'time', 'location', 'summary', 'type'].forEach(k => { if (fields[k] !== undefined) updated[k] = clone(fields[k]); });
        validateEvent(updated, b.inputTextSnapshot); updated.updatedAt = Date.now(); Object.assign(e, updated); return e;
      });
    },
    withdrawEvent(id) {
      return transaction(s => {
        const e = s.events.find(x => x.id === id); if (!e) error('NOT_FOUND', '节点不存在');
        if (e.status === 'withdrawn') return e;
        e.status = 'withdrawn'; e.updatedAt = Date.now();
        const r = recordIn(s, e.recordId);
        // 新建待整理批次，原批次和来源快照保持不变。
        const c = Object.assign(clone(e), { id: uid('candidate'), status: 'pending', selected: true });
        ['personId', 'museumId', 'recordId', 'batchId', 'candidateId', 'confirmedAt', 'updatedAt'].forEach(k => delete c[k]);
        const original = batchIn(s, e.batchId);
        s.batches.push({ id: uid('batch'), recordId: r.id, inputVersion: original.inputVersion, inputTextSnapshot: original.inputTextSnapshot, candidates: [c], restore: true, isExample: !!e.isExample, createdAt: Date.now(), confirmedAt: null });
        refreshStatus(s, r); return e;
      });
    },
    loadExample(fixture) {
      return transaction(s => {
        if (!s.person) error('NO_PERSON', '请先建立人物档案');
        const found = s.records.find(r => r.exampleKey === fixture.key); if (found) return found;
        const r = { id: uid('record'), personId: s.person.id, sourceType: 'text', title: fixture.title, originalText: fixture.text, originalTranscript: null, currentText: fixture.text, inputVersion: 1, audioPath: null, audioDuration: 0, status: 'pending', isExample: true, exampleKey: fixture.key, createdAt: Date.now(), updatedAt: Date.now(), savedAt: Date.now() };
        fixture.events.forEach(e => validateEvent(e, fixture.text));
        s.records.unshift(r); s.batches.push({ id: uid('batch'), recordId: r.id, inputVersion: 1, inputTextSnapshot: fixture.text, isExample: true, candidates: fixture.events.map(e => Object.assign(clone(e), { id: uid('candidate'), selected: true, status: 'pending' })), createdAt: Date.now(), confirmedAt: null }); return r;
      });
    }
  };
}
let instance;
let repositoryFactory;
function setRepositoryFactory(factory) { repositoryFactory = factory; instance = null; }
function getRepository() { if (repositoryFactory) return repositoryFactory(); if (!instance) instance = createRepository(wx); return instance; }
module.exports = { createRepository, getRepository, setRepositoryFactory, initial, KEY, uid, emptyTime };
