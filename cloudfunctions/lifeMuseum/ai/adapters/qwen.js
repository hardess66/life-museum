const OpenAI = require('openai');
const { LengthFinishReasonError, ContentFilterFinishReasonError } = require('openai/core/error');
const { zodResponseFormat } = require('openai/helpers/zod');
const { Envelope, validateOutput } = require('../schema');
const { AppError } = require('../errors');
const prompt = require('../prompt');
const { GuideInput, GuideReply, GUIDE_PROMPT, validateGuideReply } = require('../guide');
const AUDIO_MIME = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.webm': 'audio/webm' };
const MAX_ENCODED_AUDIO_BYTES = 10 * 1024 * 1024;

// 百炼 OpenAI 兼容协议；SDK 只向这里配置的百炼地址发请求。
function createAdapter(env = process.env) {
  const key = (env.AI_API_KEY || '').trim();
  const textModel = (env.AI_TEXT_MODEL || '').trim() || 'qwen3.7-flash';
  const asrModel = (env.AI_ASR_MODEL || '').trim() || 'qwen3-asr-flash';
  const baseURL = (env.AI_BASE_URL || '').trim() || 'https://dashscope.aliyuncs.com/compatible-mode/v1';
  const timeout = Number(env.AI_TIMEOUT_MS || 90000);
  const client = key ? new OpenAI({ apiKey: key, baseURL, timeout: Number.isFinite(timeout) && timeout > 0 ? timeout : 90000, maxRetries: 0 }) : null;
  function needClient() { if (!client) throw new AppError('AI_NOT_CONFIGURED', '尚未配置 AI 服务，请在后端设置百炼 AI_API_KEY', 503); }
  return {
    configured: !!client,
    capabilities: { transcribe: !!client, extract: !!client },
    async guide(input) {
      needClient();
      const data = GuideInput.parse(input);
      let result;
      try {
        result = await client.chat.completions.parse({ model: textModel,
          messages: [{ role: 'system', content: GUIDE_PROMPT }, { role: 'user', content: JSON.stringify(data) }],
          response_format: zodResponseFormat(GuideReply, 'memory_question'), enable_thinking: false, stream: false, max_completion_tokens: 400 });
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
      const mime = AUDIO_MIME[require('node:path').extname(file.originalname).toLowerCase()];
      if (!mime) throw new AppError('INVALID_FILE_TYPE', '千问短录音转写支持 mp3、wav 或 webm，请重新录制');
      // 仅在服务端内存中转成 data URI，不上传至素材库，不写入小程序 Storage。
      const data = 'data:' + mime + ';base64,' + file.buffer.toString('base64');
      if (Buffer.byteLength(data) > MAX_ENCODED_AUDIO_BYTES) throw new AppError('FILE_TOO_LARGE', '音频编码后不能超过 10 MB，请使用约 7.5 MB 以内的短录音', 413);
      const result = await client.chat.completions.create({
        model: asrModel,
        messages: [{ role: 'user', content: [{ type: 'input_audio', input_audio: { data } }] }],
        stream: false,
        asr_options: { enable_itn: false }
      });
      const choice = result.choices && result.choices[0];
      if (!choice || choice.finish_reason !== 'stop' || !choice.message || choice.message.refusal) throw new AppError('AI_INCOMPLETE', 'AI 未返回完整转写结果，请回听原声后重试', 502);
      const text = choice.message.content;
      if (typeof text !== 'string' || !text.trim()) throw new AppError('EMPTY_TRANSCRIPT', '没有识别到有效语音，请回听后重试', 422);
      if (text.length > 10000) throw new AppError('TEXT_TOO_LONG', '转写超过 10000 字，请使用较短录音', 422);
      return text;
    },
    async extractLifeEvents(input) {
      needClient();
      let result;
      try {
        result = await client.chat.completions.parse({
          model: textModel,
          messages: [{ role: 'system', content: prompt }, { role: 'user', content: JSON.stringify(input) }],
          response_format: zodResponseFormat(Envelope, 'life_events'),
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
      return validateOutput(choice.message.parsed, input.text).events;
    }
  };
}
module.exports = { createAdapter };
