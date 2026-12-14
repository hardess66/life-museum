const cloud = require('wx-server-sdk');
const cloudbase = require('@cloudbase/node-sdk');
const { createService, id } = require('./service');
const { createStore } = require('./store');
const { createAdapter } = require('./ai/adapters/qwen');
const { normalizeError } = require('./ai/errors');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const storage = cloudbase.init({ env: cloudbase.SYMBOL_CURRENT_ENV });
const adapter = createAdapter();
// 保留旧 version 供既有 ASR 缓存使用；整理提示词单独版本化。
const ai = { configured: adapter.configured, version: 'life-extract-v3:' + (process.env.AI_TEXT_MODEL || 'deepseek-v4.1-flash-1017') + ':' + (process.env.AI_ASR_MODEL || 'qwen-audio-3.1-asr-flash'), extractVersion: 'life-memory-v6-interview:' + (process.env.AI_TEXT_MODEL || 'deepseek-v4.1-flash-1017'), extract: input => adapter.extractLifeEvents(input), transcribe: buffer => adapter.transcribeAudio({ originalname: 'record.mp3', buffer }) };
const media = {
  async familyQR(scene, version) {
    const result = await cloud.openapi.wxacode.getUnlimited({ scene, page: 'pages/family-join/index', envVersion: ['release','trial','develop'].includes(version) ? version : 'release', width: 280 });
    if (!Buffer.isBuffer(result.buffer)) throw new Error('二维码生成失败');
    return 'data:image/png;base64,' + result.buffer.toString('base64');
  },
  getPhoneNumber: code => cloud.openapi.phonenumber.getPhoneNumber({ code }),
  sendReminder: data => cloud.openapi.subscribeMessage.send(data),
  async inviteLink(token, expiresAt, version) {
    const result = await cloud.openapi.urllink.generate({ path: 'pages/invite/index', query: 'token=' + token, isExpire: true, expireType: 0, expireTime: expiresAt, envVersion: ['release', 'trial', 'develop'].includes(version) ? version : 'release' });
    if (!result.urlLink) throw new Error('URL Link unavailable');
    return result.urlLink;
  },
  async ticket(cloudPath) {
    const result = await storage.getUploadMetadata({ cloudPath });
    if (!result.data || !result.data.url || !result.data.token) throw new Error('upload ticket failed');
    const { url, token, authorization, fileId, cosFileId } = result.data;
    return { url, token, authorization, fileID: fileId, cosFileID: cosFileId, cloudPath };
  },
  async remove(fileID) { const r = await cloud.deleteFile({ fileList: [fileID] }); const item = r.fileList && r.fileList[0]; if (!item || (item.status !== 0 && !/not.?exist|not.?found/i.test(item.errMsg || ''))) throw new Error('云端文件删除失败，请重试'); },
  async upload(cloudPath, fileContent) { return (await cloud.uploadFile({ cloudPath, fileContent })).fileID; },
  matches(fileID, path) { const match = /^cloud:\/\/([^/]+)\/(.+)$/.exec(fileID); const env = process.env.TCB_ENV || process.env.SCF_NAMESPACE; return !!match && !!env && (match[1] === env || match[1].startsWith(env + '.')) && match[2] === path; },
  async download(fileID) { return (await cloud.downloadFile({ fileID })).fileContent; },
  async url(fileID) { const r = await cloud.getTempFileURL({ fileList: [{ fileID, maxAge: 600 }] }); const item = r.fileList[0]; if (!item || item.status !== 0 || !item.tempFileURL) throw new Error('asset url failed'); return item.tempFileURL; }
};
ai.guide = input => adapter.guide(input);
ai.revise = input => adapter.revise(input);
ai.draftBio = input => adapter.draftBio(input);
ai.draftMotto = input => adapter.draftMotto(input);
ai.ocrImage = buffer => adapter.ocrImage(buffer);
ai.reviseVersion = 'life-revise-v1:' + (process.env.AI_TEXT_MODEL || 'deepseek-v4.1-flash-1017');
ai.guideVersion = 'life-guide-v2-interview:' + (process.env.AI_TEXT_MODEL || 'deepseek-v4.1-flash-1017');
const service = createService(createStore(cloud.database()), media, ai);
const SAFE_CODES = new Set(['AI_NOT_CONFIGURED', 'PHONE_REQUIRED', 'PHONE_VERIFY_FAILED', 'DELETE_PENDING', 'RECORD_DELETED', 'AI_PROCESSING', 'AUTH_CHANGED', 'INVALID_SNAPSHOT', 'IMPORT_TARGET_USED', 'EMPTY_AUDIO', 'LOGIN_REQUIRED', 'VALIDATION_ERROR', 'FORBIDDEN', 'NOT_FOUND', 'INVALID_OPERATION', 'PERSON_SIZE_LIMIT', 'CONFLICT', 'NODE_LIMIT', 'INVALID_ASSET', 'INVALID_AUDIO', 'STALE_INPUT', 'ALREADY_CONFIRMED', 'EMPTY_SELECTION', 'REPLACE_REQUIRED', 'NO_PERSON', 'EMPTY_RECORD', 'AUDIO_EXISTS', 'TRANSCRIPT_EXISTS', 'EMPTY_TRANSCRIPT', 'TEXT_TOO_LONG', 'OPERATION_REUSED', 'AI_DAILY_LIMIT', 'CLOUD_DATA_ERROR', 'FAMILY_LIMIT', 'PERSON_LIMIT']);
exports.main = async event => {
  const context = cloud.getWXContext(), userId = context.OPENID && context.APPID ? id('user', context.APPID + ':' + context.OPENID) : null;
  if (event && event.Type === 'Timer' && !context.OPENID) return event.TriggerName === 'lifeReminderSweep' ? service.sendReminders() : service.maintenance();
  try { return { ok: true, userId, data: await service.handle(context, event), error: null }; }
  catch (e) { const safe = SAFE_CODES.has(e.code) ? e : normalizeError(e); return { ok: false, userId, data: null, error: { code: safe.code, message: safe.message } }; }
};
