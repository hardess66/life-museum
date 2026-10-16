const express = require('express');
const multer = require('multer');
const { ExtractInput, validateOutput } = require('./schema');
const { AppError, normalizeError } = require('./errors');
const { createAdapter } = require('./adapters/qwen');
const { GuideInput, validateGuideReply } = require('./guide');
const MIME = { '.mp3': ['audio/mpeg', 'audio/mp3'], '.wav': ['audio/wav', 'audio/x-wav', 'audio/wave'], '.webm': ['audio/webm'] };
function validAudio(file) {
  const ext = require('node:path').extname(file.originalname).toLowerCase();
  if (!MIME[ext] || ![...MIME[ext], 'application/octet-stream'].includes(file.mimetype)) throw new AppError('INVALID_FILE_TYPE', '请上传 mp3、wav 或 webm 音频');
  return ext;
}
function checkSignature(file) {
  const ext = validAudio(file), b = file.buffer;
  const mp3 = b.length > 3 && (b.subarray(0, 3).toString() === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0));
  const wave = b.length > 12 && b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WAVE';
  const webm = b.length > 4 && b.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  if (!(ext === '.mp3' ? mp3 : ext === '.wav' ? wave : webm)) throw new AppError('INVALID_AUDIO', '文件内容不是有效音频格式，请重新录制');
}
function createApp(adapter = createAdapter()) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 0, parts: 1 }, fileFilter(req, file, cb) { try { validAudio(file); cb(null, true); } catch (e) { cb(e); } } });
  app.get('/health', (req, res) => res.json({ ok: true, data: { available: true, aiConfigured: adapter.configured, capabilities: adapter.capabilities }, error: null }));
  app.post('/api/transcribe', upload.single('file'), async (req, res, next) => {
    try {
      if (!req.file || !req.file.size) throw new AppError('EMPTY_AUDIO', '请上传非空录音');
      checkSignature(req.file);
      const text = await adapter.transcribeAudio(req.file);
      if (typeof text !== 'string' || !text.trim()) throw new AppError('EMPTY_TRANSCRIPT', '没有识别到有效语音，请回听后重试', 422);
      res.json({ ok: true, data: { text }, error: null });
    } catch (e) { next(e); }
    finally { if (req.file) { req.file.buffer = null; } }
  });
  app.post('/api/extract-events', async (req, res, next) => {
    try {
      const input = ExtractInput.parse(req.body);
      const events = await adapter.extractLifeEvents(input);
      const normalized = validateOutput({ events }, input.text);
      res.json({ ok: true, data: { events: normalized.events, inputVersion: input.inputVersion }, error: null });
    } catch (e) { next(e); }
  });
  app.post('/api/guide', async (req, res, next) => {
    try { const input = GuideInput.parse(req.body); const reply = validateGuideReply(await adapter.guide(input)); res.json({ ok: true, data: { ...reply, guidanceVersion: input.guidanceVersion }, error: null }); }
    catch (e) { next(e); }
  });
  app.use((req, res, next) => next(new AppError('NOT_FOUND', '接口不存在', 404)));
  app.use((err, req, res, next) => {
    const error = normalizeError(err);
    // 不记录请求体、录音、供应商错误正文或密钥。
    res.status(error.status).json({ ok: false, data: null, error: { code: error.code, message: error.message } });
  });
  return app;
}
module.exports = { createApp, checkSignature };
