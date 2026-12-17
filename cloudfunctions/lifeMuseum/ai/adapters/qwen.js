const { normalizeRelativeEvents } = require('../relativeTime');
const OpenAI = require('openai');
const { LengthFinishReasonError, ContentFilterFinishReasonError } = require('openai/core/error');
const { zodResponseFormat } = require('openai/helpers/zod');
const { Envelope, validateOutput } = require('../schema');
const { AppError } = require('../errors');
const prompt = require('../prompt');
const { GuideInput, GuideReply, GUIDE_PROMPT, validateGuideReply } = require('../guide');
const { RevisionReply, REVISION_PROMPT } = require('../revise');
const AUDIO_MIME = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.webm': 'audio/webm', '.m4a': 'audio/mp4' };
const MAX_ENCODED_AUDIO_BYTES = 10 * 1024 * 1024;

function detectImageMime(buffer) {
  if (Buffer.isBuffer(buffer)) {
    if (buffer.length >= 8 && buffer[0] === 137 && buffer[1] === 80 && buffer[2] === 78 && buffer[3] === 71) return 'image/png';
    if (buffer.length >= 12 && buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  }
  return 'image/jpeg';
}

function detectAudioFormat(file) {
  const buffer = file && file.buffer;
  if (Buffer.isBuffer(buffer)) {
    if (buffer.length >= 12 && buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WAVE') return '.wav';
    if (buffer.length >= 12 && buffer.subarray(4, 8).toString() === 'ftyp') return '.m4a';
    if (buffer.length >= 4 && buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) return '.webm';
  }
  return require('node:path').extname((file && file.originalname) || '.mp3').toLowerCase();
}

// 百炼 OpenAI 兼容协议；SDK 只向这里配置的百炼地址发请求。
function createAdapter(env = process.env) {
  const key = (env.AI_API_KEY || '').trim();
  const textModel = (env.AI_TEXT_MODEL || '').trim() || 'deepseek-v4.1-flash-1017';
  const asrModel = (env.AI_ASR_MODEL || '').trim() || 'qwen-audio-3.1-asr-flash';
  const baseURL = (env.AI_BASE_URL || '').trim() || 'https://dashscope.aliyuncs.com/compatible-mode/v1';
  const rawTimeout = Number(env.AI_TIMEOUT_MS);
  const timeout = rawTimeout > 0 ? rawTimeout : 90000;
  const client = key ? new OpenAI({ apiKey: key, baseURL, timeout, maxRetries: 0 }) : null;
  function needClient() { if (!client) throw new AppError('AI_NOT_CONFIGURED', '尚未配置 AI 服务，请在后端设置百炼 AI_API_KEY', 503); }
  async function structured(schema, name, request) {
    if (!textModel.startsWith('deepseek-')) return client.chat.completions.parse({ ...request, response_format: zodResponseFormat(schema, name) });
    const format = zodResponseFormat(schema, name);
    const messages = [...request.messages, { role: 'system', content: '只返回符合以下 JSON Schema 的 JSON 对象，所有必填字段必须提供：' + JSON.stringify(format.json_schema.schema) }];
    const result = await client.chat.completions.create({ ...request, messages, response_format: { type: 'json_object' } });
    const choice = result.choices && result.choices[0];
    if (choice && choice.finish_reason === 'stop' && choice.message && !choice.message.refusal) choice.message.parsed = schema.parse(JSON.parse(choice.message.content));
    return result;
  }
  return {
    configured: !!client,
    capabilities: { transcribe: !!client, extract: !!client },
    async revise(input) {
      needClient();
      try {
        const result = await structured(RevisionReply, 'story_revision', { model: textModel, messages: [{ role: 'system', content: REVISION_PROMPT }, { role: 'user', content: JSON.stringify(input) }], enable_thinking: false, stream: false, max_completion_tokens: 5000 });
        const choice = result.choices && result.choices[0];
        if (!choice || choice.finish_reason !== 'stop' || !choice.message || choice.message.refusal || !choice.message.parsed) throw new Error('incomplete');
        return choice.message.parsed;
      } catch (e) { if (e.status || e.code) throw e; throw new AppError('INVALID_AI_OUTPUT', '这次修改建议不完整，原稿保持不变，请重试', 502); }
    },
    async guide(input) {
      needClient();
      const data = GuideInput.parse(input);
      let result;
      try {
        result = await structured(GuideReply, 'memory_question', { model: textModel,
          messages: [{ role: 'system', content: GUIDE_PROMPT }, { role: 'user', content: JSON.stringify(data) }],
          enable_thinking: false, stream: false, max_completion_tokens: 400 });
      } catch (e) {
        if (e instanceof LengthFinishReasonError || e instanceof ContentFilterFinishReasonError || ['SyntaxError', 'ZodError'].includes(e.name)) throw new AppError('INVALID_AI_OUTPUT', '这次追问不完整，可以继续使用基础引导', 502);
        throw e;
      }
      const choice = result.choices && result.choices[0];
      if (!choice || choice.finish_reason !== 'stop' || !choice.message || choice.message.refusal || !choice.message.parsed) throw new AppError('AI_INCOMPLETE', '智能追问暂不可用，讲述仍保留', 502);
      return validateGuideReply(choice.message.parsed);
    },
    async transcribeAudio(file) {
      needClient();
      const ext = detectAudioFormat(file);
      const mime = AUDIO_MIME[ext];
      if (!mime) throw new AppError('INVALID_FILE_TYPE', '千问短录音转写支持 mp3、wav、m4a 或 webm，请重新录制');
      // 仅在服务端内存中转成 data URI，不上传至素材库，不写入小程序 Storage。
      const data = 'data:' + mime + ';base64,' + file.buffer.toString('base64');
      if (Buffer.byteLength(data) > MAX_ENCODED_AUDIO_BYTES) throw new AppError('FILE_TOO_LARGE', '音频编码后不能超过 10 MB，请使用约 7.5 MB 以内的短录音', 413);
      let text;
      if (asrModel === 'qwen-audio-3.1-asr-flash') {
        // 此模型使用官方 DashScope 语音接口，不支持 OpenAI 兼容接口。
        const response = await fetch('https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation', {
          method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: asrModel,
            input: { messages: [{ role: 'user', content: [{ type: 'input_audio', input_audio: { data } }] }] },
            parameters: { format: ext.slice(1).toLowerCase(), sample_rate: '16000' }
          }),
          signal: AbortSignal.timeout(timeout)
        });
        let result = null;
        try { result = await response.json(); } catch (ignored) {}
        if (result && /ASR_RESPONSE_HAVE_NO_WORDS|NO_SPEECH|EMPTY_AUDIO/i.test(String(result.message || '') + ' ' + String(result.code || ''))) {
          throw new AppError('EMPTY_TRANSCRIPT', '没有识别到有效语音，请回听后重试', 422);
        }
        if (!response.ok) { const error = new Error((result && result.message) || 'ASR request failed'); error.status = response.status; throw error; }
        if (result && result.code) throw new AppError('AI_PROVIDER_ERROR', '语音转写暂不可用，请稍后重试', 502);
        text = result && result.output && result.output.text;
      } else {
        const result = await client.chat.completions.create({
          model: asrModel,
          messages: [{ role: 'user', content: [{ type: 'input_audio', input_audio: { data } }] }],
          stream: false, asr_options: { enable_itn: false }
        });
        const choice = result.choices && result.choices[0];
        if (!choice || choice.finish_reason !== 'stop' || !choice.message || choice.message.refusal) throw new AppError('AI_INCOMPLETE', 'AI 未返回完整转写结果，请回听原声后重试', 502);
        text = choice.message.content;
      }
      if (typeof text !== 'string' || !text.trim()) throw new AppError('EMPTY_TRANSCRIPT', '没有识别到有效语音，请回听后重试', 422);
      if (text.length > 10000) throw new AppError('TEXT_TOO_LONG', '转写超过 10000 字，请使用较短录音', 422);
      return text;
    },
    async extractLifeEvents(input) {
      needClient();
      let result;
      try {
        result = await structured(Envelope, 'life_events', {
          model: textModel,
          messages: [{ role: 'system', content: prompt }, { role: 'user', content: JSON.stringify(input) }],
          enable_thinking: false,
          stream: false,
          max_completion_tokens: 12000
        });
      } catch (e) {
        if (e instanceof LengthFinishReasonError || e instanceof ContentFilterFinishReasonError || ['SyntaxError', 'ZodError'].includes(e.name)) throw new AppError('INVALID_AI_OUTPUT', 'AI 返回内容不完整或结构错误，请重试', 502);
        throw e;
      }
      const choice = result.choices && result.choices[0];
      if (!choice || choice.finish_reason !== 'stop' || !choice.message || choice.message.refusal || !choice.message.parsed) throw new AppError('AI_INCOMPLETE', 'AI 未返回完整整理结果，可能被拒绝或截断，请重试', 502);
      const events = validateOutput(choice.message.parsed, input.text).events;
      return validateOutput({ events: normalizeRelativeEvents(events, input.timeContext) }, input.text).events;
    },
    async draftBio(input) {
      needClient();
      const result = await client.chat.completions.create({
        model: textModel,
        messages: [
          {
            role: 'system',
            content:
              '你是人生博物馆的传记编辑。请严格依据提供的人物资料与已入馆故事，起草一段温和克制、平实准确的中文人物生平初稿（200–600 字，不超过 1500 字）。严禁编造任何未提供的年份、职业、地点、荣誉或亲属关系；无事实处留白不臆测。只输出纯正文，不要标题和解释。'
          },
          { role: 'user', content: JSON.stringify(input) }
        ],
        enable_thinking: false,
        stream: false,
        max_completion_tokens: 1500
      });
      const choice = result.choices && result.choices[0];
      const text = choice && choice.message && typeof choice.message.content === 'string' ? choice.message.content.trim() : '';
      if (!text) throw new AppError('AI_INCOMPLETE', '暂未生成生平初稿，请稍后重试', 502);
      return text.slice(0, 1800);
    },
    async draftMotto(input) {
      needClient();
      const result = await client.chat.completions.create({
        model: textModel,
        messages: [
          {
            role: 'system',
            content:
              '你是家族记忆整理员。根据用户提供的家庭聊天或记录，提炼简洁真挚的家风家训、祖籍与迁徙史草稿，返回 JSON：{"motto":"","ancestralHome":"","migrationHistory":""}。严禁编造未提及的事实。'
          },
          { role: 'user', content: JSON.stringify(input) }
        ],
        response_format: { type: 'json_object' },
        enable_thinking: false,
        stream: false,
        max_completion_tokens: 1000
      });
      const choice = result.choices && result.choices[0];
      const parsed = choice && choice.message && choice.message.content ? JSON.parse(choice.message.content) : {};
      return {
        motto: String(parsed.motto || '').trim().slice(0, 1000),
        ancestralHome: String(parsed.ancestralHome || '').trim().slice(0, 100),
        migrationHistory: String(parsed.migrationHistory || '').trim().slice(0, 2000)
      };
    },
    async ocrImage(buffer) {
      needClient();
      const visionModel = (env.AI_VISION_MODEL || '').trim() || 'qwen-vl-ocr';
      const dataUrl = 'data:' + detectImageMime(buffer) + ';base64,' + buffer.toString('base64');
      const result = await client.chat.completions.create({
        model: visionModel,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: dataUrl } },
              { type: 'text', text: '请逐字准确识别图中的全部中文和标点，保留自然段落，不要总结、改写或添加额外说明。' }
            ]
          }
        ],
        stream: false,
        max_completion_tokens: 4000
      });
      const choice = result.choices && result.choices[0];
      const text = choice && choice.message && typeof choice.message.content === 'string' ? choice.message.content.trim() : '';
      if (!text) throw new AppError('AI_INCOMPLETE', '未能从图片中识别到文字，请拍摄清晰后重试', 502);
      return text.slice(0, 30000);
    }
  };
}
module.exports = { createAdapter, detectImageMime, detectAudioFormat };
