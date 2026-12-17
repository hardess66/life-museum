const { validateEvent, emptyTime } = require('../utils/events');
const { topicFor, userText, interviewStages, MAX_MESSAGES, MAX_VOICE_SOURCES, voiceSources } = require('./guidance');
const { storyRecordIds, storyRevision, storyPhotoIds } = require('./storyLinks');
const { editableFields, revisionTarget, validateRevision } = require('./storyRevision');
const KEY = 'life-museum.snapshot.v1';
const clone = x => JSON.parse(JSON.stringify(x));
const uid = prefix => prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
const defaultUid = uid;
function error(code, message) { const e = new Error(message); e.code = code; throw e; }
function initial() { return { schemaVersion: 1, person: null, records: [], batches: [], events: [], museum: null }; }
function createRepository(storage, options = {}) {
  const uid = options.uid || defaultUid;
  const clock = options.now || Date.now;
  function read() {
    const value = storage.getStorageSync(KEY);
    return value ? clone(value) : initial();
  }
  function transaction(change) {
    const state = read();
    const result = change(state);
    storage.setStorageSync(KEY, state);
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
  function cardSegment(s, record, target) {
    const batch = batchIn(s, target.batchId);
    if (batch.recordId !== record.id || batch.confirmedAt || record.correction) error('STALE_INPUT', '故事卡片已变化，请重新打开');
    assertCurrent(s, batch);
    const candidate = batch.candidates.find(c => c.id === target.candidateId);
    if (!candidate) error('STALE_INPUT', '这段故事已变化，请重新选择');
    return { batch, candidate };
  }
  function refreshStatus(s, r) {
    const current = s.batches.filter(b => b.recordId === r.id && b.inputVersion === r.inputVersion);
    if (current.some(b => !b.confirmedAt)) r.status = 'pending';
    else if (s.events.some(e => storyRecordIds(e).includes(r.id) && e.status === 'confirmed') && current.some(b => b.confirmedAt)) r.status = 'organized';
    else r.status = r.savedAt ? 'saved' : 'draft';
  }
  function ensureMuseum(s, name) {
    if (!s.person) error('NO_PERSON', '请先建立人物档案');
    if (!s.museum) s.museum = { id: uid('museum'), personId: s.person.id, name: (name || s.person.name + '的人生博物馆').trim(), description: '把普通日子，珍藏成一生。', createdAt: clock() };
    return s.museum;
  }
  return {
    read,
    savePerson(data) {
      return transaction(s => {
        const name = String(data.name || '').trim();
        if (!name || name.length > 30) error('VALIDATION_ERROR', '请输入 1–30 字的姓名或称谓');
        const old = s.person || {};
        const today = new Date();
        const currentDate = [today.getFullYear(), String(today.getMonth()+1).padStart(2,'0'), String(today.getDate()).padStart(2,'0')].join('-');
        function parseFlexibleDate(raw, label) {
          const text = String(raw || '').trim();
          if (!text) return { date: '', year: null };
          const year = Number(text.slice(0, 4));
          if (!/^\d{4}(?:-\d{2}-\d{2})?$/.test(text) || !year || year > today.getFullYear()) error('VALIDATION_ERROR', label + '请填写年份或年-月-日');
          if (text.length > 4) {
            const parsed = new Date(text + 'T00:00:00Z');
            if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text || text > currentDate) error('VALIDATION_ERROR', '请填写有效的' + label);
          }
          return { date: text, year };
        }
        let birthDate = data.birthDate === undefined ? String(old.birthDate || old.birthYear || '') : String(data.birthDate || '').trim();
        if (data.birthDate === undefined && data.birthYear !== undefined && String(data.birthYear || '') !== birthDate.slice(0,4)) birthDate = String(data.birthYear || '');
        if (data.birthDate === undefined && /^\d{1,3}$/.test(birthDate)) birthDate = birthDate.padStart(4,'0');
        const birth = parseFlexibleDate(birthDate, '出生日期');
        let deathDate = data.deathDate === undefined ? String(old.deathDate || old.deathYear || '') : String(data.deathDate || '').trim();
        if (data.deathDate === undefined && data.deathYear !== undefined && String(data.deathYear || '') !== deathDate.slice(0,4)) deathDate = String(data.deathYear || '');
        const death = parseFlexibleDate(deathDate, '逝世日期');
        if (birth.year && death.year && death.year < birth.year) error('VALIDATION_ERROR', '逝世年份不能早于出生年份');
        if (birth.date.length === 10 && death.date.length === 10 && death.date < birth.date) error('VALIDATION_ERROR', '逝世日期不能早于出生日期');
        const gender = data.gender === undefined ? old.gender || '' : data.gender;
        const deceased = data.deceased === undefined ? (death.date ? true : !!old.deceased) : data.deceased;
        if (!['', 'male', 'female'].includes(gender) || typeof deceased !== 'boolean') error('VALIDATION_ERROR', '人物资料格式不正确');
        const birthPlace = data.birthPlace === undefined ? String(old.birthPlace || '') : String(data.birthPlace || '').trim();
        if (birthPlace.length > 100) error('VALIDATION_ERROR', '出生地最多 100 字');
        const occupation = data.occupation === undefined ? String(old.occupation || '') : String(data.occupation || '').trim();
        if (occupation.length > 60) error('VALIDATION_ERROR', '职业最多 60 字');
        const customKinship = data.customKinship === undefined ? String(old.customKinship || '') : String(data.customKinship || '').trim();
        if (customKinship.length > 16) error('VALIDATION_ERROR', '家庭习惯称呼最多 16 字');
        let identityTags = old.identityTags || [];
        if (data.identityTags !== undefined) {
          if (!Array.isArray(data.identityTags)) error('VALIDATION_ERROR', '身份标签格式不正确');
          identityTags = [...new Set(data.identityTags.map(t => String(t || '').trim()).filter(Boolean))];
          if (identityTags.length > 12 || identityTags.some(t => t.length > 20)) error('VALIDATION_ERROR', '最多选择 12 个身份标签，每个不超过 20 字');
        }
        const bio = data.bio === undefined ? String(old.bio || '') : String(data.bio || '');
        if (bio.length > 2000) error('VALIDATION_ERROR', '简介与生平最多 2000 字');
        s.person = Object.assign({}, s.person || { id: uid('person'), createdAt: clock() }, {
          name, birthYear: birth.year, birthDate: birth.date,
          deathYear: deceased ? death.year : null, deathDate: deceased ? death.date : '',
          gender, deceased, birthPlace, occupation, customKinship, identityTags, bio, updatedAt: clock()
        });
        return s.person;
      });
    },
    createRecord(sourceType, guidanceParentId) {
      return transaction(s => {
        if (!s.person) error('NO_PERSON', '请先建立人物档案');
        if (!['text', 'voice'].includes(sourceType)) error('VALIDATION_ERROR', '记录类型不正确');
        const r = { id: uid('record'), personId: s.person.id, sourceType, title: '', originalText: null, originalTranscript: null, currentText: '', inputVersion: 1, audioPath: null, audioDuration: 0, status: 'draft', createdAt: clock(), updatedAt: clock(), savedAt: null };
        if (guidanceParentId) {
          const parent = recordIn(s, guidanceParentId);
          if (sourceType !== 'voice' || !parent.guidance || parent.personId !== r.personId) error('VALIDATION_ERROR', '语音回答所属的对话不正确');
          r.guidanceParent = { recordId: parent.id, version: parent.guidance.version };
        }
        s.records.unshift(r); return r;
      });
    },
    createGuidedRecord(topicId, targetEventId, opening) {
      return transaction(s => {
        if (!s.person) error('NO_PERSON', '请先建立人物档案');
        const topic = topicFor(topicId), now = clock();
        const target = targetEventId && s.events.find(e => e.id === targetEventId && e.status === 'confirmed');
        if (targetEventId && !target) error('NOT_FOUND', '故事已撤回或不存在');
        const r = { id: uid('record'), personId: s.person.id, sourceType: 'text', title: topic.label + '里的记忆', originalText: null, originalTranscript: null, currentText: '', inputVersion: 1, audioPath: null, audioDuration: 0, status: 'draft', createdAt: now, updatedAt: now, savedAt: null,
          guidance: { stage: 'time_place', topic: topic.id, version: 1, smart: false, draft: '', messages: [{ id: uid('message'), role: 'assistant', content: topic.opening, kind: 'basic' }] } };
        if (opening) {
          if (typeof opening.text !== 'string' || !opening.text.trim() || opening.text.length > 240 ||
              typeof opening.openingQuestionHint !== 'string' || !opening.openingQuestionHint.trim() || opening.openingQuestionHint.length > 240)
            error('VALIDATION_ERROR', '引导主题不正确');
          r.guidance.theme = opening.text;
          r.guidance.messages[0].content = opening.openingQuestionHint;
          if (opening.comment) {
            const c = opening.comment;
            r.guidance.comment = { id: String(c.id), title: String(c.title).slice(0, 100), authorName: String(c.authorName).slice(0, 40),
              text: String(c.text || '').slice(0, 500), seconds: Number(c.seconds) || 0, eventId: String(c.eventId) };
          }
        }
        if (target) {
          r.targetEventId = target.id; r.resumeQuestion = target.nextQuestion || ''; r.title = '补充：' + target.title.slice(0, 95);
          r.guidance.messages[0].content = target.nextQuestion || '关于这段故事，你还想补充什么？';
        }
        s.records.unshift(r); return r;
      });
    },
    saveNextQuestion(id, question) {
      return transaction(s => {
        const r = recordIn(s, id);
        if (!r.guidance || typeof question !== 'string' || question.length > 240) error('VALIDATION_ERROR', '待续问题最多 240 字');
        r.guidance.nextQuestion = question.trim(); r.updatedAt = clock(); return r;
      });
    },
    createRevisionDraft(eventId, supplementId = '') {
      return transaction(s => {
        const correction = { eventId, supplementId }, { part } = revisionTarget(s, correction), now = clock();
        const r = { id: uid('record'), personId: s.person.id, sourceType: 'text', title: '修改：' + part.title.slice(0, 95), correction,
          originalText: null, originalTranscript: null, currentText: '', inputVersion: 1, audioPath: null, audioDuration: 0, status: 'draft', createdAt: now, updatedAt: now, savedAt: null,
          guidance: { topic: 'everyday', version: 1, smart: false, draft: '', messages: [{ id: uid('message'), role: 'assistant', content: '这段故事哪里要改？', kind: 'basic' }] } };
        s.records.unshift(r); return r;
      });
    },
    saveRevisionProposal(recordId, revision, instruction, fields, sources) {
      return transaction(s => {
        const r = recordIn(s, recordId);
        if (!r.correction || r.correction.appliedAt) error('ALREADY_CONFIRMED', '这次修改已完成，请重新发起');
        const { event, part } = revisionTarget(s, r.correction);
        if (storyRevision(event) !== revision || typeof instruction !== 'string' || !instruction.trim() || instruction.length > 10000) error('STALE_INPUT', '故事或修改要求已变化，请重新生成');
        r.guidance.draft = instruction;
        if (sources) {
          validateVoiceSources(s, r, sources);
          r.guidance.draftSourceRecordIds = sources.slice();
        }
        r.correction.proposal = { revision, instruction, fields: validateRevision(fields, part, batchIn(s, part.batchId).inputTextSnapshot) };
        r.updatedAt = clock(); return r;
      });
    },
    applyRevision(recordId) {
      return transaction(s => {
        const r = recordIn(s, recordId), link = r.correction;
        if (!link) error('NOT_FOUND', '修改草稿不存在');
        const { event, part } = revisionTarget(s, link);
        if (link.appliedAt) return event;
        const p = link.proposal;
        if (!p || storyRevision(event) !== p.revision || r.guidance.draft !== p.instruction) error('STALE_INPUT', '故事或修改要求已变化，请重新核对');
        const fields = validateRevision(p.fields, part, batchIn(s, part.batchId).inputTextSnapshot);
        const before = editableFields(part), now = clock();
        Object.assign(part, fields); event.revision = storyRevision(event) + 1; event.updatedAt = now;
        event.corrections = (event.corrections || []).concat({ id: uid('correction'), recordId, supplementId: link.supplementId, before, after: clone(fields), confirmedAt: now });
        const g = r.guidance;
        g.messages.push({ id: uid('message'), role: 'user', content: p.instruction, sourceRecordIds: (g.draftSourceRecordIds || []).slice(), recordedAt: now });
        g.version++; g.draft = ''; g.draftSourceRecordIds = [];
        r.currentText = userText(g.messages); r.originalText = p.instruction; r.inputVersion++; r.savedAt = now; r.updatedAt = now; r.status = 'organized';
        link.appliedAt = now; delete link.proposal; return event;
      });
    },
    setStoryQuestion(id, question) {
      return transaction(s => {
        const e = s.events.find(item => item.id === id && item.status === 'confirmed');
        if (!e) error('NOT_FOUND', '故事已撤回或不存在');
        if (typeof question !== 'string' || question.length > 240) error('VALIDATION_ERROR', '待续问题最多 240 字');
        if ((e.nextQuestion || '') !== question.trim()) e.followupRevision = (e.followupRevision || 0) + 1;
        e.nextQuestion = question.trim(); delete e.nextQuestionRecordId; e.updatedAt = clock(); return e;
      });
    },
    saveGuidedDraft(id, text, sourceRecordIds) {
      return transaction(s => {
        const r = recordIn(s, id);
        if (!r.guidance || typeof text !== 'string' || text.length > 10000) error('VALIDATION_ERROR', '回答最多 10000 字');
        if (r.correction && r.correction.appliedAt) error('ALREADY_CONFIRMED', '修改已应用，请重新发起');
        if (r.correction && text !== r.guidance.draft) delete r.correction.proposal;
        const sources = text.trim() ? (sourceRecordIds === undefined ? r.guidance.draftSourceRecordIds || [] : sourceRecordIds) : [];
        validateVoiceSources(s, r, sources);
        r.guidance.draft = text; r.guidance.draftSourceRecordIds = sources.slice(); r.updatedAt = clock(); return r;
      });
    },
    setGuidedSmart(id, enabled) {
      return transaction(s => { const r = recordIn(s, id); if (!r.guidance || typeof enabled !== 'boolean') error('VALIDATION_ERROR', '引导设置不正确'); r.guidance.smart = enabled; return r; });
    },
    appendGuidedAnswer(id, text, version, sourceRecordId, opening, openingId, cardEdit) {
      return transaction(s => {
        const r = recordIn(s, id), g = r.guidance;
        if (!g) error('VALIDATION_ERROR', '这不是一条引导记录');
        if (r.targetEventId && s.batches.some(b => b.recordId === r.id && b.confirmedAt)) error('ALREADY_CONFIRMED', '这次补充已保存，请从故事页继续补充');
        if (sourceRecordId && !Array.isArray(sourceRecordId) && g.messages.some(m => voiceSources(m).includes(sourceRecordId))) return r;
        if (g.version !== version) error('STALE_INPUT', '对话已变化，请重新打开后继续');
        if (typeof opening === 'string' && opening.trim() && !r.targetEventId && g.messages.length === 1 && g.messages[0].role === 'assistant') g.messages[0].content = opening.trim().slice(0, 240);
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
        const sourceIds = sources || (sourceRecordId ? [sourceRecordId] : []);
        const sourceDates = sourceIds.map(id => recordIn(s, id).createdAt).filter(Number.isFinite);
        const answer = { id: uid('message'), role: 'user', content: text.trim(), recordedAt: sourceDates.length ? Math.min(...sourceDates) : clock() };
        if (sources && sources.length) answer.sourceRecordIds = sources.slice();
        else if (sourceRecordId && !Array.isArray(sourceRecordId)) answer.sourceRecordId = sourceRecordId;
        if (cardEdit && cardEdit.commandOnly) {
          answer.kind = 'cardCommand';
          g.messages.push(answer); g.version++; g.draft = ''; g.draftSourceRecordIds = [];
          r.updatedAt = clock();
          return r;
        }
        if (!r.timeReferenceAt) r.timeReferenceAt = answer.recordedAt;
        const combined = userText(g.messages.concat(answer));
        if (combined.length > 10000) error('TEXT_TOO_LONG', '这段讲述已接近 10000 字，请先整理，再另开一段故事');
        if (cardEdit) {
          const { batch, candidate } = cardSegment(s, r, cardEdit);
          if (cardEdit.captionAssetId) {
            const photo = (r.photos || []).find(p => p.assetId === cardEdit.captionAssetId);
            if (!photo || !(candidate.photoIds || []).includes(photo.assetId)) error('STALE_INPUT', '照片已变化，请重新选择');
            photo.caption = answer.content;
          } else {
            const current = editableFields(candidate), before = cardEdit.before;
            if (!before || Object.keys(current).some(key => key === 'time'
              ? !before.time || Object.keys(current.time).some(k => before.time[k] !== current.time[k])
              : JSON.stringify(current[key]) !== JSON.stringify(before[key]))) error('STALE_INPUT', '这段故事刚有修改，请再发送一次');
            Object.assign(candidate, validateRevision(cardEdit.fields, candidate, combined));
          }
          batch.inputTextSnapshot = combined; batch.inputVersion = r.inputVersion + 1;
        }
        g.messages.push(answer); g.version++; g.draft = ''; g.draftSourceRecordIds = []; g.nextQuestion = '';
        r.currentText = combined; r.inputVersion++; r.originalText = r.originalText === null ? answer.content : r.originalText;
        r.savedAt = r.savedAt || clock(); r.updatedAt = clock(); refreshStatus(s, r); return r;
      });
    },
    appendGuidedQuestion(id, question, version, kind, stage) {
      return transaction(s => {
        const r = recordIn(s, id), g = r.guidance;
        if (!g || g.version !== version) error('STALE_INPUT', '对话已变化，未加入过期的追问');
        if (typeof question !== 'string' || !question.trim() || question.length > 240 || !['basic', 'ai'].includes(kind)) error('VALIDATION_ERROR', '追问内容不正确');
        if (g.messages.length >= MAX_MESSAGES) error('TEXT_TOO_LONG', '请先整理这一段故事，再开始新的讲述');
        if (stage) {
          const previous = interviewStages.indexOf(g.stage || 'time_place'), next = interviewStages.indexOf(stage);
          if (previous < 0 || next < previous || next < 0) error('STALE_INPUT', '采访阶段已变化');
          g.followups = stage === g.stage ? (g.followups || 0) + 1 : 1;
          g.stage = stage;
        }
        g.messages.push({ id: uid('message'), role: 'assistant', content: question.trim(), kind }); g.version++; r.updatedAt = clock(); return r;
      });
    },
    setInterviewStage(id, stage) {
      return transaction(s => {
        const r = recordIn(s, id), g = r.guidance;
        if (!g) error('VALIDATION_ERROR', '对话不存在');
        if (stage === 'organizing' && !r.currentText.trim()) error('EMPTY_RECORD', '请先讲述故事');
        if (stage === 'organizing' && !['time_place', 'event_people_relation', 'feeling', 'supplement_confirm', 'organizing'].includes(g.stage || 'time_place')) error('STALE_INPUT', '故事已整理');
        if (stage === 'supplement_confirm' && g.stage !== 'organizing') error('STALE_INPUT', '采访阶段已变化');
        if (stage === 'completed' && g.stage !== 'photo_prompt') error('STALE_INPUT', '请先保存故事');
        if (!['organizing', 'supplement_confirm', 'completed'].includes(stage)) error('VALIDATION_ERROR', '采访阶段不正确');
        g.stage = stage;
        r.updatedAt = clock();
        return r;
      });
    },
    saveRecord(id, patch, explicit) {
      return transaction(s => {
        const r = recordIn(s, id);
        const text = patch.currentText === undefined ? r.currentText : patch.currentText;
        const title = patch.title === undefined ? r.title : patch.title;
        if (typeof text !== 'string' || text.length > 10000 || typeof title !== 'string' || title.length > 100) error('VALIDATION_ERROR', '正文最多 10000 字，标题最多 100 字');
        if (explicit && !text.trim() && !r.audioPath) error('EMPTY_RECORD', '先写下一段往事，或录一段声音');
        if (text !== r.currentText) { if (!r.timeReferenceAt && text.trim()) r.timeReferenceAt = r.sourceType === 'voice' ? r.createdAt : clock(); r.currentText = text; r.inputVersion += 1; }
        r.title = title;
        if (explicit) {
          r.savedAt = r.savedAt || clock();
          if (r.sourceType === 'text' && r.originalText === null && text.trim()) r.originalText = text;
        }
        r.updatedAt = clock(); refreshStatus(s, r); return r;
      });
    },
    attachPhoto(id, photo, target) {
      return transaction(s => {
        const r = recordIn(s, id);
        if (!photo || !/^asset_[a-zA-Z0-9_-]+$/.test(photo.assetId || '') || typeof photo.fileID !== 'string' || !photo.fileID.startsWith('cloud://')) error('INVALID_ASSET', '照片尚未上传完成');
        r.photos = r.photos || [];
        if (r.photos.some(p => p.assetId === photo.assetId)) return r;
        const stories = s.events.filter(e => e.status === 'confirmed' && storyRecordIds(e).includes(r.id));
        if (target && target.eventId) {
          const event = stories.find(e => e.id === target.eventId && e.recordId === r.id);
          if (!event) error('STALE_INPUT', '故事已撤回或变化');
          if (storyPhotoIds(s, event).length >= 4) error('VALIDATION_ERROR', '每篇故事最多添加 4 张照片');
          r.photos.push({ assetId: photo.assetId, fileID: photo.fileID, eventId: event.id });
        } else {
          if (stories.length) error('VALIDATION_ERROR', '请从故事详情补充照片');
          if (r.photos.length >= 4) error('VALIDATION_ERROR', '每篇故事最多添加 4 张照片');
          if (target) {
            const { candidate } = cardSegment(s, r, target);
            candidate.photoIds = (candidate.photoIds || []).concat(photo.assetId);
          }
          r.photos.push({ assetId: photo.assetId, fileID: photo.fileID });
        }
        r.updatedAt = clock(); r.savedAt = r.savedAt || clock(); refreshStatus(s, r); return r;
      });
    },
    attachAttachment(id, attachment) {
      return transaction(s => {
        const r = recordIn(s, id);
        if (!attachment || !/^asset_[a-zA-Z0-9_-]+$/.test(attachment.assetId || '') || typeof attachment.fileID !== 'string' || !attachment.fileID.startsWith('cloud://')) error('INVALID_ASSET', '附件尚未上传完成');
        const kind = attachment.kind;
        if (!['photo', 'video', 'audio', 'document'].includes(kind)) error('VALIDATION_ERROR', '不支持的附件类型');
        const name = String(attachment.name || '附件').trim().slice(0, 120);
        const size = Number(attachment.size) || 0;
        const duration = Number(attachment.duration) || 0;
        r.attachments = r.attachments || [];
        if (r.attachments.some(a => a.assetId === attachment.assetId)) return r;
        if (r.attachments.length >= 6) error('VALIDATION_ERROR', '每段记录最多添加 6 个附件');
        r.attachments.push({ assetId: attachment.assetId, fileID: attachment.fileID, kind, name, size, duration });
        r.updatedAt = clock(); r.savedAt = r.savedAt || clock(); refreshStatus(s, r); return r;
      });
    },
    removeAttachment(id, assetId) {
      return transaction(s => {
        const r = recordIn(s, id);
        r.attachments = (r.attachments || []).filter(a => a.assetId !== assetId);
        r.updatedAt = clock(); return r;
      });
    },
    removeStoryPhoto(eventId, assetId) {
      return transaction(s => {
        const event = s.events.find(e => e.id === eventId && e.status === 'confirmed');
        if (!event) error('NOT_FOUND', '故事已撤回或不存在');
        if (storyPhotoIds(s, event).includes(assetId))
          event.hiddenPhotoIds = (event.hiddenPhotoIds || []).concat(assetId);
        return event;
      });
    },
    attachAudio(id, audioPath, duration, assetId) {
      return transaction(s => {
        const r = recordIn(s, id);
        if (r.sourceType !== 'voice' || r.audioPath) error('AUDIO_EXISTS', '重新录制会创建另一条记录，以保留已有原声');
        if (typeof audioPath !== 'string' || !Number.isFinite(duration) || duration < 500 || duration > 180000) error('EMPTY_AUDIO', '录音请控制在 0.5 秒至 3 分钟');
        r.audioPath = audioPath; if (assetId) r.audioAssetId = assetId; r.audioDuration = duration; r.savedAt = clock(); r.status = 'saved'; r.updatedAt = clock(); return r;
      });
    },
    applyTranscript(id, text, audioPath, inputVersion) {
      return transaction(s => {
        const r = recordIn(s, id);
        if (r.sourceType !== 'voice' || !audioPath || r.audioPath !== audioPath || r.inputVersion !== inputVersion) error('STALE_INPUT', '记录已变化，未覆盖当前内容');
        if (typeof text !== 'string' || !text.trim()) error('EMPTY_TRANSCRIPT', '没有识别到有效语音，请回听后重试');
        if (text.length > 10000) error('TEXT_TOO_LONG', '转写超过 10000 字，请使用较短的录音');
        if (r.originalTranscript !== null) error('TRANSCRIPT_EXISTS', '已有原始转写，请直接编辑当前文本');
        r.timeReferenceAt = r.timeReferenceAt || r.createdAt; r.originalTranscript = text; r.originalText = text; r.currentText = text; r.inputVersion += 1; r.updatedAt = clock(); refreshStatus(s, r); return r;
      });
    },
    storeBatch(id, inputVersion, inputTextSnapshot, events) {
      return transaction(s => {
        const r = recordIn(s, id);
        if (r.inputVersion !== inputVersion || r.currentText !== inputTextSnapshot) error('STALE_INPUT', '内容已修改，请重新提取');
        if (!inputTextSnapshot.trim() || !Array.isArray(events) || events.length > 30) error('VALIDATION_ERROR', '整理结果格式不正确');
        events.forEach(e => validateEvent(e, inputTextSnapshot));
        const b = { id: uid('batch'), recordId: id, inputVersion, inputTextSnapshot, createdAt: clock(), confirmedAt: null, candidates: events.map(e => Object.assign(clone(e), { id: uid('candidate'), selected: true, status: 'pending' })) };
        s.batches.push(b); if (r.guidance && !r.correction) r.guidance.stage = 'card_review'; refreshStatus(s, r); return b;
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
        if (b.confirmedAt) return s.events.filter(e => (e.batchId === b.id || (e.supplements || []).some(part => part.batchId === b.id)) && e.status === 'confirmed');
        const r = assertCurrent(s, b);
        const selected = b.candidates.filter(c => c.selected);
        if (!selected.length) error('EMPTY_SELECTION', '请至少选择一个节点，或稍后整理');
        selected.forEach(c => validateEvent(c, b.inputTextSnapshot));
        if (r.targetEventId) {
          const target = s.events.find(e => e.id === r.targetEventId && e.status === 'confirmed');
          if (!target) error('NOT_FOUND', '原故事已撤回或删除，补充材料仍保留');
          if (s.batches.some(other => other.recordId === r.id && other.confirmedAt)) error('ALREADY_CONFIRMED', '这次讲述已经补充过，请从故事页开始新的补充');
          if (storyPhotoIds(s, target).length + (r.photos || []).length > 4 && (r.photos || []).length) error('VALIDATION_ERROR', '每篇故事最多添加 4 张照片');
          const parts = selected.map(c => {
            const part = { id: c.id, recordId: r.id, batchId: b.id, confirmedAt: clock() };
            ['title', 'time', 'location', 'summary', 'type', 'people', 'issues', 'evidenceQuote'].forEach(key => { part[key] = clone(c[key]); });
            if (c.photoIds) part.photoIds = c.photoIds.slice();
            return part;
          });
          target.supplements = (target.supplements || []).concat(parts);
          target.followupRevision = (target.followupRevision || 0) + 1;
          target.revision = storyRevision(target) + 1; target.updatedAt = clock();
          const nextQuestion = r.guidance && r.guidance.nextQuestion || '';
          if (nextQuestion || (target.nextQuestion || '') === (r.resumeQuestion || '')) {
            target.nextQuestion = nextQuestion;
            if (nextQuestion) target.nextQuestionRecordId = r.id; else delete target.nextQuestionRecordId;
          }
          b.candidates.forEach(c => { c.status = c.selected ? 'confirmed' : 'ignored'; }); b.confirmedAt = clock();
          if (r.guidance) { r.guidance.nextQuestion = ''; r.guidance.stage = 'completed'; }
          refreshStatus(s, r); return [target];
        }
        const old = s.events.filter(e => e.recordId === r.id && e.status === 'confirmed' && e.batchId !== b.id);
        if (old.length && !replaceExisting && !b.restore) error('REPLACE_REQUIRED', '这条记录已有入馆节点，请确认是否替换');
        const active = s.events.filter(e => e.status === 'confirmed').length;
        if (active - (b.restore ? 0 : old.length) + selected.length > 100) error('NODE_LIMIT', '每位成员最多 100 个有效节点。当前已有 ' + active + ' 个，请减少本次选择或先整理已有节点');
        const museum = ensureMuseum(s);
        if (!b.restore) old.forEach(e => { e.status = 'withdrawn'; e.updatedAt = clock(); });
        const created = [];
        b.candidates.forEach(c => {
          c.status = c.selected ? 'confirmed' : 'ignored';
          if (!c.selected) return;
          const existing = s.events.find(e => e.batchId === b.id && e.candidateId === c.id);
          if (existing) return;
          const e = Object.assign(clone(c), { id: uid('event'), candidateId: c.id, personId: r.personId, museumId: museum.id, recordId: r.id, batchId: b.id, status: 'confirmed', confirmedAt: clock(), updatedAt: clock() });
          delete e.supplements; delete e.corrections; delete e.nextQuestion; delete e.nextQuestionRecordId; e.revision = 0; e.followupRevision = 0;
          const restored = b.restoreEventId && s.events.find(item => item.id === b.restoreEventId);
          if (restored && restored.supplements) e.supplements = clone(restored.supplements);
          if (restored && restored.corrections) e.corrections = clone(restored.corrections);
          if (restored && restored.nextQuestion) { e.nextQuestion = restored.nextQuestion; if (restored.nextQuestionRecordId) e.nextQuestionRecordId = restored.nextQuestionRecordId; }
          if (selected.length === 1 && r.guidance && r.guidance.nextQuestion) { e.nextQuestion = r.guidance.nextQuestion; e.nextQuestionRecordId = r.id; }
          const overflow = storyPhotoIds(s, e).slice(4);
          if (overflow.length) e.hiddenPhotoIds = [...(e.hiddenPhotoIds || []), ...overflow];
          delete e.selected; s.events.push(e); created.push(e);
        });
        b.confirmedAt = clock(); if (r.guidance && created.length === 1) { r.guidance.stage = 'photo_prompt'; r.guidance.eventId = created[0].id; } if (r.guidance && selected.length === 1) r.guidance.nextQuestion = ''; refreshStatus(s, r); return created;
      });
    },
    createMuseum(name) { return transaction(s => { if (!String(name || '').trim() || name.length > 60) error('VALIDATION_ERROR', '馆名请填写 1–60 字'); return ensureMuseum(s, name); }); },
    updateEvent(id, fields, expectedRevision, supplementId) {
      return transaction(s => {
        const e = s.events.find(x => x.id === id); if (!e || e.status !== 'confirmed') error('NOT_FOUND', '节点已撤回或不存在');
        if (expectedRevision !== undefined && expectedRevision !== storyRevision(e)) error('STALE_INPUT', '故事已变化，请保留修改并重新核对');
        const target = supplementId ? (e.supplements || []).find(part => part.id === supplementId) : e;
        if (!target) error('NOT_FOUND', '这段补充已不存在');
        const b = batchIn(s, target.batchId);
        const updated = Object.assign({}, target);
        ['title', 'time', 'location', 'summary', 'type', 'people', 'isMilestone'].forEach(k => { if (fields[k] !== undefined) updated[k] = clone(fields[k]); });
        validateEvent(updated, b.inputTextSnapshot); Object.assign(target, updated);
        e.revision = storyRevision(e) + 1; e.updatedAt = clock(); return e;
      });
    },
    withdrawEvent(id) {
      return transaction(s => {
        const e = s.events.find(x => x.id === id); if (!e) error('NOT_FOUND', '节点不存在');
        if (e.status === 'withdrawn') return e;
        e.status = 'withdrawn'; e.updatedAt = clock();
        const r = recordIn(s, e.recordId);
        // 新建待整理批次，原批次和来源快照保持不变。
        const c = Object.assign(clone(e), { id: uid('candidate'), status: 'pending', selected: true });
        ['personId', 'museumId', 'recordId', 'batchId', 'candidateId', 'confirmedAt', 'updatedAt'].forEach(k => delete c[k]);
        const original = batchIn(s, e.batchId);
        s.batches.push({ id: uid('batch'), recordId: r.id, inputVersion: original.inputVersion, inputTextSnapshot: original.inputTextSnapshot, candidates: [c], restore: true, restoreEventId: e.id, createdAt: clock(), confirmedAt: null });
        if (r.guidance && r.guidance.eventId === e.id) { r.guidance.stage = 'card_review'; delete r.guidance.eventId; }
        refreshStatus(s, r); return e;
      });
    },

  };
}
let instance;
let repositoryFactory;
function setRepositoryFactory(factory) { repositoryFactory = factory; instance = null; }
function getRepository() { if (repositoryFactory) return repositoryFactory(); if (!instance) instance = createRepository(wx); return instance; }
module.exports = { createRepository, getRepository, setRepositoryFactory, initial, KEY, uid, emptyTime };
