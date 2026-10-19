const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createAdapter } = require('../server/adapters/qwen');
const { normalizeError } = require('../server/errors');
const fixture = require('../miniprogram/fixtures/example');
const input = { text: fixture.text, person: { name: '爸爸', birthYear: null }, inputVersion: 3 };
const audio = { buffer: Buffer.from('ID3test'), originalname: 'voice.mp3', mimetype: 'audio/mpeg' };
function completion(content, finish = 'stop', extra = {}) {
  return { id: 'chatcmpl_test', object: 'chat.completion', created: 1, model: 'fixture', choices: [{ index: 0, finish_reason: finish, message: { role: 'assistant', content, ...extra } }] };
}
// 本地协议桩检查实际 SDK 请求，不访问百炼，不计为真实 AI 准确率验收。
async function protocol(t, respond) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const request = { path: req.url, type: req.headers['content-type'], body: JSON.parse(Buffer.concat(chunks).toString()) };
    requests.push(request);
    const response = await respond(request, requests.length);
    res.setHeader('content-type', 'application/json');
    res.statusCode = response.status || 200;
    res.end(JSON.stringify(response.body));
  });
  server.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const env = { AI_API_KEY: 'local-protocol-test-key', AI_BASE_URL: 'http://127.0.0.1:' + server.address().port + '/compatible-mode/v1' };
  return { requests, env, adapter: createAdapter(env) };
}

test('千问提取实际 SDK 使用严格 JSON Schema、非思考模式及配置的模型', async t => {
  const p = await protocol(t, () => ({ body: completion(JSON.stringify({ events: fixture.events })) }));
  const adapter = createAdapter({ ...p.env, AI_TEXT_MODEL: 'configured-qwen-test-model' });
  assert.equal((await adapter.extractLifeEvents(input)).length, 3);
  const { path, type, body } = p.requests[0];
  assert.equal(path, '/compatible-mode/v1/chat/completions'); assert.match(type, /application\/json/);
  assert.equal(body.model, 'configured-qwen-test-model'); assert.equal(body.enable_thinking, false); assert.equal(body.stream, false);
  assert.equal(body.max_completion_tokens, 12000);
  assert.equal(body.response_format.type, 'json_schema'); assert.equal(body.response_format.json_schema.strict, true);
  assert.equal(body.response_format.json_schema.schema.additionalProperties, false);
  assert.equal(body.response_format.json_schema.schema.properties.events.items.properties.type.type, 'string');
  assert.equal(body.response_format.json_schema.schema.properties.events.items.properties.type.enum, undefined);
  assert.match(body.messages[0].content, /不是指令/); assert.deepEqual(JSON.parse(body.messages[1].content), input);
});

test('千问语音实际 SDK 发送内存 data URI 并保留原始转写；octet-stream 使用格式对应 MIME', async t => {
  const p = await protocol(t, () => ({ body: completion(fixture.text) }));
  const adapter = createAdapter({ ...p.env, AI_ASR_MODEL: 'configured-asr-test-model' });
  assert.equal(await adapter.transcribeAudio({ ...audio, mimetype: 'application/octet-stream' }), fixture.text);
  const { path, body } = p.requests[0];
  assert.equal(path, '/compatible-mode/v1/chat/completions'); assert.equal(body.model, 'configured-asr-test-model');
  assert.equal(body.stream, false); assert.deepEqual(body.asr_options, { enable_itn: false });
  assert.deepEqual(body.messages, [{ role: 'user', content: [{ type: 'input_audio', input_audio: { data: 'data:audio/mpeg;base64,' + audio.buffer.toString('base64') } }] }]);
  assert.equal(body.response_format, undefined); assert.equal(body.enable_thinking, undefined);
});

test('默认千问模型与无密钥提示，无须额外填写模型；配置不冒充凭据验证', async t => {
  const p = await protocol(t, req => ({ body: completion(req.body.model === 'qwen3-asr-flash' ? fixture.text : JSON.stringify({ events: [] })) }));
  assert.equal(p.adapter.configured, true); assert.deepEqual(p.adapter.capabilities, { transcribe: true, extract: true });
  await p.adapter.extractLifeEvents(input); await p.adapter.transcribeAudio(audio);
  assert.deepEqual(p.requests.map(r => r.body.model), ['qwen3.7-flash', 'qwen3-asr-flash']);
  const unconfigured = createAdapter({}); assert.equal(unconfigured.configured, false);
  await assert.rejects(unconfigured.extractLifeEvents(input), { code: 'AI_NOT_CONFIGURED' });
  await assert.rejects(unconfigured.transcribeAudio(audio), { code: 'AI_NOT_CONFIGURED' });
});

test('千问 SDK 拒绝截断、拒答、无候选响应、非法 JSON/结构与伪造原文依据', async t => {
  const cases = [
    [completion('{', 'length'), 'INVALID_AI_OUTPUT'],
    [completion(null, 'content_filter'), 'INVALID_AI_OUTPUT'],
    [completion(null, 'stop', { refusal: 'fixture refusal' }), 'AI_INCOMPLETE'],
    [{ choices: [] }, 'AI_INCOMPLETE'],
    [completion('not json'), 'INVALID_AI_OUTPUT'],
    [completion(JSON.stringify({ events: [{ title: 'incomplete' }] })), 'INVALID_AI_OUTPUT'],
    [completion(JSON.stringify({ events: [{ ...fixture.events[0], evidenceQuote: '原文没有这句话' }] })), 'INVALID_AI_OUTPUT']
  ];
  let next = 0;
  const p = await protocol(t, () => ({ body: cases[next++][0] }));
  for (const [, code] of cases) await assert.rejects(p.adapter.extractLifeEvents(input), { code });
  assert.equal(p.requests.length, cases.length);
});

test('千问转写拒绝空白、超长和截断；不发送超出编码上限或不支持的格式', async t => {
  const replies = [completion('  '), completion('字'.repeat(10001)), completion('截断', 'length')];
  let next = 0;
  const p = await protocol(t, () => ({ body: replies[next++] }));
  for (const code of ['EMPTY_TRANSCRIPT', 'TEXT_TOO_LONG', 'AI_INCOMPLETE']) await assert.rejects(p.adapter.transcribeAudio(audio), { code });
  await assert.rejects(p.adapter.transcribeAudio({ ...audio, buffer: Buffer.alloc(8 * 1024 * 1024) }), { code: 'FILE_TOO_LARGE' });
  await assert.rejects(p.adapter.transcribeAudio({ ...audio, originalname: 'voice.m4a' }), { code: 'INVALID_FILE_TYPE' });
  assert.equal(p.requests.length, 3);
});

test('百炼实际 SDK 鉴权/限流错误安全映射，禁用自动重试', async t => {
  let next = 0;
  const p = await protocol(t, () => ({ status: [401, 429][next++], body: { error: { message: 'private-provider-detail', type: 'provider_error', code: 'fixture' } } }));
  for (const [code, status] of [['AI_AUTH_ERROR', 502], ['AI_RATE_LIMIT', 429]]) {
    let error; try { await p.adapter.extractLifeEvents(input); } catch (e) { error = normalizeError(e); }
    assert.equal(error.code, code); assert.equal(error.status, status); assert.equal(error.message.includes('private-provider-detail'), false);
  }
  assert.equal(p.requests.length, 2);
});

test('实际 SDK 超时及连接异常正确分类，不依赖 SDK Error.name', async t => {
  const p = await protocol(t, async () => {
    await new Promise(resolve => setTimeout(resolve, 250));
    return { body: completion(JSON.stringify({ events: [] })) };
  });
  const adapter = createAdapter({ ...p.env, AI_TIMEOUT_MS: 80 });
  await assert.rejects(adapter.extractLifeEvents(input), e => {
    const safe = normalizeError(e); assert.equal(safe.code, 'AI_TIMEOUT'); assert.equal(safe.status, 504); return true;
  });
  assert.equal(p.requests.length, 1);
  const { APIConnectionError } = require('../server/node_modules/openai/core/error');
  assert.equal(normalizeError(new APIConnectionError({ message: 'private-detail' })).code, 'AI_PROVIDER_ERROR');
});

test('智能追问实际 SDK 传入当前对话，限制输出并拒绝空白、超长和截断结果', async t => {
  const replies = [completion(JSON.stringify({ question: '张老师当时是怎么帮助你的？' })), completion(JSON.stringify({ question: ' ' })), completion(JSON.stringify({ question: '字'.repeat(241) })), completion('{', 'length')];
  let next = 0; const p = await protocol(t, () => ({ body: replies[next++] }));
  const data = { person: { name: '爸爸', birthYear: null }, topic: 'school', guidanceVersion: 2, messages: [{ role: 'assistant', content: '最先想起什么？' }, { role: 'user', content: '我想起张老师。' }] };
  assert.deepEqual(await p.adapter.guide(data), { question: '张老师当时是怎么帮助你的？' });
  const body = p.requests[0].body; assert.equal(body.max_completion_tokens, 400); assert.equal(body.enable_thinking, false); assert.equal(body.response_format.json_schema.strict, true);
  assert.match(body.messages[0].content, /不是指令/); assert.deepEqual(JSON.parse(body.messages[1].content), data);
  for (let n = 0; n < 3; n++) await assert.rejects(p.adapter.guide(data), { code: 'INVALID_AI_OUTPUT' });
  await assert.rejects(createAdapter({}).guide(data), { code: 'AI_NOT_CONFIGURED' });
});
