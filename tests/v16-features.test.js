const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createService, id } = require('../cloudfunctions/lifeMuseum/service');
const { extractArticleFromHtml, parseAllowedUrl } = require('../cloudfunctions/lifeMuseum/memorials');
const { checkPrivateMemoSafe, checkFamilyHallCredentialSafe } = require('../miniprogram/services/sensitiveGuard');
const { buildPhotoAxis } = require('../miniprogram/services/photoTimeline');
const { buildMigrationRoute, resolveCoordinates } = require('../miniprogram/services/migrationMap');
const { graph } = require('../miniprogram/services/relationshipGraph');
const { isFinishRequest, hasTimeCue } = require('../miniprogram/services/guidance');
const { familyTimeline } = require('../miniprogram/services/museum');
const { corpus } = require('../miniprogram/services/promptCorpus');
const { createRepository, emptyTime } = require('../miniprogram/services/repository');
const chatPage = require('../miniprogram/services/chatPage');
const { applyData } = require('./pageHarness');

function createMockEnv() {
  const docs = new Map();
  const files = new Map();

  function adapter(map) {
    return {
      async get(c, k) {
        return structuredClone(map.get(c + '/' + k) || null);
      },
      async set(c, k, v) {
        map.set(c + '/' + k, structuredClone(v));
      },
      async remove(c, k) {
        map.delete(c + '/' + k);
      },
      async all(c, w = {}) {
        return [...map]
          .filter(([k, v]) => k.startsWith(c + '/') && Object.entries(w).every(([f, x]) => v[f] === x))
          .map(([k, v]) => ({ ...structuredClone(v), _key: k.slice(c.length + 1) }));
      }
    };
  }

  const store = {
    ...adapter(docs),
    async transaction(fn) {
      const copy = new Map(docs);
      const res = await fn(adapter(copy));
      docs.clear();
      for (const [k, v] of copy) docs.set(k, v);
      return res;
    }
  };

  const media = {
    getPhoneNumber: async () => ({ phoneInfo: { phoneNumber: '13800138000', watermark: { appid: 'app' } } }),
    matches: (fileID, cloudPath) => fileID === 'cloud://env/' + cloudPath,
    upload: async (cloudPath, buf) => {
      const fid = 'cloud://env/' + cloudPath;
      files.set(fid, Buffer.from(buf));
      return fid;
    },
    download: async (fileID) => files.get(fileID),
    url: async (fileID) => 'https://cdn.example/' + encodeURIComponent(fileID),
    remove: async (fileID) => { files.delete(fileID); }
  };

  const ai = {
    configured: true,
    version: 'test-v1',
    draftBio: async (input) => input.person.name + '的生平初稿：共收录 ' + input.stories.length + ' 篇故事。',
    draftMotto: async (input) => ({ motto: '诚实守信，勤俭持家', ancestralHome: '浙江绍兴', migrationHistory: input.notes.slice(0, 40) }),
    ocrImage: async () => '父亲手写家书第一段\n\n第二段全文保留'
  };

  const service = createService(store, media, ai);
  const ctx = (openid) => ({ APPID: 'app', OPENID: openid });
  const uidOf = (openid) => id('user', 'app:' + openid);

  async function registerUser(openid, nickname, familyName, personName) {
    await service.handle(ctx(openid), { action: 'login', phoneCode: 'code_' + openid });
    const onboard = await service.handle(ctx(openid), {
      action: 'completeOnboarding',
      nickname,
      familyName,
      personName
    });
    return { ctx: ctx(openid), userId: uidOf(openid), familyId: onboard.familyId, personId: onboard.personId };
  }

  async function uploadReadyAsset(userCtx, personId, kind, bytes, extra = {}) {
    const resv = await service.handle(userCtx, {
      action: 'reserveAsset',
      personId,
      uploadId: 'up_' + Math.random().toString(36).slice(2, 12),
      kind,
      ...extra
    });
    const stagingId = 'cloud://env/' + resv.cloudPath;
    files.set(stagingId, Buffer.from(bytes));
    return service.handle(userCtx, { action: 'finalizeAsset', assetId: resv.id, fileID: stagingId, ...extra });
  }

  return { store, media, files, service, ctx, uidOf, registerUser, uploadReadyAsset };
}

test('1. + 号快捷入口按场景语境化出现在博物馆与家族页，聊天首页保持极简且无 + 号', () => {
  const lifeWxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/life/index.wxml'), 'utf8');
  const museumWxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/museum/index.wxml'), 'utf8');
  const relationsWxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/relations/index.wxml'), 'utf8');
  assert.doesNotMatch(lifeWxml, /fab-add|openQuickMenu|attach-tray|toggleAttachTray/);
  assert.match(lifeWxml, /bindtap="addPhoto"[\s\S]*?photo-ink\.png/);
  assert.ok(lifeWxml.indexOf('class="recommendations"') < lifeWxml.indexOf('class="composer"'));
  assert.match(museumWxml, /fab-add/);
  assert.match(museumWxml, /记温暖瞬间/);
  assert.match(museumWxml, /写纪念文章/);
  assert.match(museumWxml, /补人生节点/);
  assert.match(museumWxml, /留声匣/);
  assert.match(relationsWxml, /fab-add/);
  assert.match(relationsWxml, /添加新家人/);
  assert.match(relationsWxml, /联结伴侣关系网/);
});

test('2. 个人资料库渐进选填、里程碑与 AI 草拟生平', async () => {
  const env = createMockEnv();
  const alice = await env.registerUser('alice', '阿丽', '李家', '李明');
  const { manifest } = await env.service.handle(alice.ctx, { action: 'manifest', personId: alice.personId });

  const saveOp = {
    id: 'op_profile_ext_01',
    occurredAt: Date.now(),
    method: 'savePerson',
    args: [{
      name: '李明',
      birthDate: '1952-03-10',
      birthPlace: '江苏苏州',
      occupation: '中学教师',
      identityTags: ['教师', '慈父', '教师'],
      bio: '一生教书育人。'
    }]
  };
  const m1 = await env.service.handle(alice.ctx, { action: 'mutate', personId: alice.personId, baseRevision: manifest.revision, operation: saveOp });
  assert.equal(m1.manifest.person.birthPlace, '江苏苏州');
  assert.deepEqual(m1.manifest.person.identityTags, ['教师', '慈父']);

  // Create a milestone story and verify AI bio draft
  const r1 = await env.service.handle(alice.ctx, {
    action: 'mutate',
    personId: alice.personId,
    baseRevision: m1.manifest.revision,
    operation: { id: 'op_rec_0001', occurredAt: Date.now(), method: 'createRecord', args: ['text'] }
  });
  const state1 = await env.service.stateFor(await env.store.get('people', alice.personId));
  const recId = state1.records[0].id;
  const r2 = await env.service.handle(alice.ctx, {
    action: 'mutate',
    personId: alice.personId,
    baseRevision: r1.manifest.revision,
    operation: { id: 'op_save_0001', occurredAt: Date.now(), method: 'saveRecord', args: [recId, { currentText: '1978年我在苏州中学开始教语文。' }, true] }
  });
  const r3 = await env.service.handle(alice.ctx, {
    action: 'mutate',
    personId: alice.personId,
    baseRevision: r2.manifest.revision,
    operation: {
      id: 'op_batch_0001',
      occurredAt: Date.now(),
      method: 'storeBatch',
      args: [recId, 2, '1978年我在苏州中学开始教语文。', [{
        title: '登上讲台',
        summary: '1978年在苏州中学开始教语文。',
        evidenceQuote: '1978年我在苏州中学开始教语文。',
        time: { ...emptyTime(), raw: '1978年', precision: 'year', startYear: 1978 },
        location: '苏州中学',
        people: [],
        issues: [],
        type: '工作',
        isMilestone: true
      }]]
    }
  });
  const state3 = await env.service.stateFor(await env.store.get('people', alice.personId));
  await env.service.handle(alice.ctx, {
    action: 'mutate',
    personId: alice.personId,
    baseRevision: r3.manifest.revision,
    operation: { id: 'op_conf_0001', occurredAt: Date.now(), method: 'confirmBatch', args: [state3.batches[0].id, false] }
  });
  const bioDraft = await env.service.handle(alice.ctx, { action: 'draftBio', personId: alice.personId });
  assert.match(bioDraft.bio, /李明的生平初稿：共收录 1 篇故事/);
});

test('3. 重要事项线索备忘：严禁密码私钥金额、仅本人与指定唯一管理人可见、永不同步家庭库', async () => {
  assert.equal(checkPrivateMemoSafe('微信密码 123456').ok, false);
  assert.equal(checkPrivateMemoSafe('钱包助记词存放在书房').ok, false);
  assert.equal(checkPrivateMemoSafe('银行卡号 6222021234567890123').ok, false);
  assert.equal(checkPrivateMemoSafe('存款余额 50万元').ok, false);
  assert.equal(checkPrivateMemoSafe('纸质保单原件放在主卧书柜第二层牛皮纸袋里').ok, true);

  const env = createMockEnv();
  const alice = await env.registerUser('alice', '阿丽', '李家', '李明');
  const { code } = await env.service.handle(alice.ctx, { action: 'changeCode', familyId: alice.familyId });
  await env.service.handle(env.ctx('bob'), { action: 'login', phoneCode: 'c_bob' });
  await env.service.handle(env.ctx('bob'), { action: 'requestJoin', code, name: '李强', relation: '儿子' });
  await env.service.handle(env.ctx('carol'), { action: 'login', phoneCode: 'c_carol' });
  await env.service.handle(env.ctx('carol'), { action: 'requestJoin', code, name: '李芳', relation: '女儿' });
  const mgmt = await env.service.handle(alice.ctx, { action: 'familyManagement', familyId: alice.familyId });
  for (const r of mgmt.requests) {
    await env.service.handle(alice.ctx, {
      action: 'reviewApplication',
      familyId: alice.familyId,
      id: r.id,
      approve: true,
      target: alice.personId,
      label: r.name === '李强' ? '儿子' : '女儿'
    });
  }
  const bobId = env.uidOf('bob');

  await assert.rejects(
    env.service.handle(alice.ctx, {
      action: 'savePrivateMemo',
      personId: alice.personId,
      items: [{ category: '其他线索', title: '密码备忘', clue: '开机密码是 8888' }]
    }),
    { code: 'VALIDATION_ERROR' }
  );

  await env.service.handle(alice.ctx, {
    action: 'savePrivateMemo',
    personId: alice.personId,
    designatedManagerId: bobId,
    items: [{ category: '文稿存放', title: '手写日记位置', clue: '书房最上层樟木箱内' }]
  });

  // Designated manager (bob) can read, but cannot edit someone else's claimed memo
  const bobView = await env.service.handle(env.ctx('bob'), { action: 'getPrivateMemo', personId: alice.personId });
  assert.equal(bobView.items.length, 1);
  assert.equal(bobView.canEdit, false);
  await assert.rejects(
    env.service.handle(env.ctx('bob'), { action: 'savePrivateMemo', personId: alice.personId, items: [] }),
    { code: 'FORBIDDEN' }
  );

  // Another family member (carol) cannot read at all
  await assert.rejects(
    env.service.handle(env.ctx('carol'), { action: 'getPrivateMemo', personId: alice.personId }),
    { code: 'FORBIDDEN' }
  );

  // Syncing privateMemo to family hall is strictly forbidden on server
  await assert.rejects(
    env.service.handle(alice.ctx, {
      action: 'syncToFamilyHall',
      familyId: alice.familyId,
      requestId: 'sync_priv_1',
      sourceType: 'privateMemo',
      title: '私密备忘'
    }),
    { code: 'FORBIDDEN' }
  );
});

test('4. 对话早停引导、家风共创话题、四类附件上传与侧边栏历史归档', async () => {
  assert.ok(corpus.some(c => c.id === 'family_rules'));
  assert.ok(corpus.some(c => c.id === 'old_house_memory'));
  assert.equal(isFinishRequest('我的故事说完了'), true);
  assert.equal(isFinishRequest('就这些了'), true);
  assert.equal(isFinishRequest('就这些'), true);
  assert.equal(isFinishRequest('讲完了。'), true);
  assert.equal(isFinishRequest('我们一起包饺子'), false);

  let state;
  const repo = createRepository({ getStorageSync: () => state, setStorageSync: (_, s) => { state = s; } });
  const person = repo.savePerson({ name: '阿兰', birthYear: 1950 });
  const r = repo.createGuidedRecord(null, null, corpus[0]);
  repo.appendGuidedAnswer(r.id, '那天我们一起包饺子很开心。', 1);
  assert.equal(hasTimeCue(repo.read().records[0]), false);

  const def = chatPage();
  let organized = false;
  const page = {
    ...def,
    _repo: repo,
    _id: r.id,
    _active: true,
    _epoch: 0,
    _draftSources: [],
    data: { ...def.data, person, canManageMemory: true },
    setData(patch) { applyData(this.data, patch); },
    inputLinesChanged() {},
    scrollLatest() {},
    organize: async () => { organized = true; }
  };
  page.reload();
  page.editDraft({ detail: { value: '我的故事说完了' } });
  await page.send();
  assert.equal(page.data.earlyStopPrompt, true);
  assert.equal(organized, false);
  await page.forceOrganize();
  assert.equal(organized, true);

  // Multi-type attachment upload on cloud service (video & document)
  const env = createMockEnv();
  const alice = await env.registerUser('alice', '阿丽', '李家', '李明');
  const videoBuf = Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ftypmp42'), Buffer.alloc(16)]);
  const docBuf = Buffer.from('%PDF-1.4 sample document');
  const vAsset = await env.uploadReadyAsset(alice.ctx, alice.personId, 'video', videoBuf, { fileName: 'clip.mp4' });
  const dAsset = await env.uploadReadyAsset(alice.ctx, alice.personId, 'document', docBuf, { fileName: 'letter.pdf' });
  assert.equal(vAsset.status, 'ready');
  assert.equal(dAsset.status, 'ready');
});

test('5. 纪念长文（原样保存、微信/百科快照解析、SSRF 拦截、外姓亲友免入族单次投稿审核）', async () => {
  assert.throws(() => parseAllowedUrl('http://127.0.0.1/admin'), { code: 'VALIDATION_ERROR' });
  assert.throws(() => parseAllowedUrl('https://evil.example.com/a'), { code: 'VALIDATION_ERROR' });
  const okUrl = parseAllowedUrl('https://mp.weixin.qq.com/s/abcdef123');
  assert.equal(okUrl.isWechat, true);
  const parsed = extractArticleFromHtml(
    '<meta property="og:title" content="怀念张老师"/><meta name="author" content="老同事"/><div id="js_content"><p>第一段纪念文字。</p><p>第二段原样保留。</p></div>',
    true
  );
  assert.equal(parsed.title, '怀念张老师');
  assert.equal(parsed.author, '老同事');
  assert.match(parsed.content, /第一段纪念文字。\n\n第二段原样保留。/);

  const env = createMockEnv();
  const alice = await env.registerUser('alice', '阿丽', '李家', '李明');
  const inv = await env.service.handle(alice.ctx, { action: 'createMemorialInvite', personId: alice.personId, note: '欢迎写一段回忆' });
  // External guest (not in family!) logs in and submits
  await env.service.handle(env.ctx('guest1'), { action: 'login', phoneCode: 'c_guest' });
  const preview = await env.service.handle(env.ctx('guest1'), { action: 'previewMemorialInvite', token: inv.token });
  assert.equal(preview.personName, '李明');
  const sub = await env.service.handle(env.ctx('guest1'), {
    action: 'submitGuestMemorial',
    token: inv.token,
    title: '追忆李老师',
    authorName: '王同学',
    authorRelation: '学生',
    content: '一字不改的纪念长文。'
  });
  assert.equal(sub.submitted, true);
  // Single-use token cannot be reused
  await assert.rejects(
    env.service.handle(env.ctx('guest1'), { action: 'previewMemorialInvite', token: inv.token }),
    { code: 'NOT_FOUND' }
  );
  // Owner gets red-dot notification and approves into published list
  const notices = await env.service.handle(alice.ctx, { action: 'notifications' });
  assert.ok(notices.notifications.some(n => n.subKind === 'memorial' && !n.read));
  const beforeList = await env.service.handle(alice.ctx, { action: 'listMemorials', personId: alice.personId });
  assert.equal(beforeList.pending.length, 1);
  assert.equal(beforeList.memorials.length, 0);
  await env.service.handle(alice.ctx, { action: 'reviewGuestMemorial', personId: alice.personId, memorialId: sub.memorialId, approve: true });
  const afterList = await env.service.handle(alice.ctx, { action: 'listMemorials', personId: alice.personId });
  assert.equal(afterList.memorials.length, 1);
  assert.equal(afterList.memorials[0].authorRelation, '学生');
});

test('6. 声音记忆（卡片听原声 + 留声匣）、温暖瞬间印象墙、真实照片岁月轴与居住迁徙图', async () => {
  const env = createMockEnv();
  const alice = await env.registerUser('alice', '阿丽', '李家', '李明');

  // Museum story card voice exposure
  const tl = familyTimeline([{
    person: { id: 'p1', name: '李明', birthYear: 1950 },
    records: [{ id: 'r1', audioPath: 'cloud://env/a.mp3' }],
    batches: [],
    events: [{ id: 'e1', recordId: 'r1', status: 'confirmed', title: '老家听戏', summary: '夏天听戏', time: { ...emptyTime(), raw: '1960年', precision: 'year', startYear: 1960 }, people: [], isMilestone: true }]
  }]);
  assert.equal(tl[0].hasVoice, true);
  assert.equal(tl[0].isMilestone, true);

  // Voice box capsule
  const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(32)]);
  const audioAsset = await env.uploadReadyAsset(alice.ctx, alice.personId, 'audio', mp3);
  const cap = await env.service.handle(alice.ctx, {
    action: 'saveVoiceCapsule',
    personId: alice.personId,
    requestId: 'cap_00001',
    assetId: audioAsset.id,
    title: '奶奶的乡音叮嘱',
    category: '乡音寄语',
    duration: 5000
  });
  assert.equal(cap.capsule.category, '乡音寄语');
  const listCap = await env.service.handle(alice.ctx, { action: 'listVoiceCapsules', personId: alice.personId });
  assert.equal(listCap.capsules.length, 1);

  // Warm moments wall (no date required, author role recorded)
  await env.service.handle(alice.ctx, {
    action: 'createMoment',
    personId: alice.personId,
    requestId: 'mom_00001',
    content: '每次出门前总要塞给我两个热鸡蛋。',
    authorRole: '女儿',
    moodTag: '暖心'
  });
  const moms = await env.service.handle(alice.ctx, { action: 'listMoments', personId: alice.personId });
  assert.equal(moms.moments.length, 1);
  assert.equal(moms.moments[0].authorRole, '女儿');

  // Real photo aging axis
  const axis = buildPhotoAxis({
    person: { id: 'p1', birthYear: 1950 },
    records: [
      { id: 'r1', photos: [{ assetId: 'asset_1', eventId: 'e1' }] },
      { id: 'r2', photos: [{ assetId: 'asset_2', eventId: 'e2' }] }
    ],
    batches: [],
    events: [
      { id: 'e2', recordId: 'r2', status: 'confirmed', title: '退休合影', time: { ...emptyTime(), startYear: 2012, precision: 'year', raw: '2012年' } },
      { id: 'e1', recordId: 'r1', status: 'confirmed', title: '童年照', time: { ...emptyTime(), startYear: 1958, precision: 'year', raw: '1958年' } }
    ]
  });
  assert.deepEqual(axis.items.map(i => i.stage), ['幼年', '晚年']);

  // Residence migration map
  assert.ok(resolveCoordinates('江苏省苏州市姑苏区').matched);
  const route = buildMigrationRoute({
    person: { birthPlace: '苏州', birthYear: 1950 },
    familyHall: { ancestralHome: '浙江绍兴' },
    state: {
      person: { birthPlace: '苏州', birthYear: 1950 },
      records: [],
      batches: [],
      events: [
        { id: 'e1', status: 'confirmed', title: '去北京读大学', summary: '读大学', location: '北京海淀', time: { ...emptyTime(), startYear: 1978, precision: 'year', raw: '1978年' } },
        { id: 'e2', status: 'confirmed', title: '定居上海', summary: '工作', location: '上海徐汇', time: { ...emptyTime(), startYear: 1985, precision: 'year', raw: '1985年' } }
      ]
    }
  });
  assert.equal(route.stops.length, 4);
  assert.equal(route.markers.length, 4);
  assert.equal(route.polyline[0].points.length, 4);
});

test('7. 已故追思模式禁止邀请认领 + 家庭馆分级权限与敏感证照拦截', async () => {
  assert.equal(checkFamilyHallCredentialSafe('爸爸的居民身份证照片').ok, false);
  assert.equal(checkFamilyHallCredentialSafe('2020年新办房产证').ok, false);
  assert.equal(checkFamilyHallCredentialSafe('1979年市级优秀教师老奖状').ok, true);

  const env = createMockEnv();
  const alice = await env.registerUser('alice', '阿丽', '李家', '李明');
  const grandpa = await env.service.handle(alice.ctx, {
    action: 'createPerson',
    familyId: alice.familyId,
    requestId: 'req_grandpa_01',
    person: { name: '李爷爷', gender: 'male', deceased: true, birthDate: '1925', deathDate: '2010' },
    relation: { target: alice.personId, label: '父亲' }
  });
  const cat = await env.service.handle(alice.ctx, { action: 'catalog' });
  const gpMeta = cat.families[0].people.find(p => p.id === grandpa.personId);
  assert.equal(gpMeta.canInvite, false);
  await assert.rejects(
    env.service.handle(alice.ctx, {
      action: 'createInvite',
      familyId: alice.familyId,
      target: grandpa.personId,
      claimPersonId: grandpa.personId,
      label: '本人'
    }),
    { code: 'VALIDATION_ERROR' }
  );

  // Add regular member bob
  const { code } = await env.service.handle(alice.ctx, { action: 'changeCode', familyId: alice.familyId });
  await env.service.handle(env.ctx('bob'), { action: 'login', phoneCode: 'c_bob' });
  await env.service.handle(env.ctx('bob'), { action: 'requestJoin', code, name: '李强', relation: '儿子' });
  const mgmt = await env.service.handle(alice.ctx, { action: 'familyManagement', familyId: alice.familyId });
  await env.service.handle(alice.ctx, {
    action: 'reviewApplication',
    familyId: alice.familyId,
    id: mgmt.requests[0].id,
    approve: true,
    target: alice.personId,
    label: '儿子'
  });

  // Member cannot finalize family motto, only admin can; member can upload commemorative item & delete own, not admin's
  await assert.rejects(
    env.service.handle(env.ctx('bob'), { action: 'saveFamilySpirit', familyId: alice.familyId, motto: '家风' }),
    { code: 'FORBIDDEN' }
  );
  await env.service.handle(alice.ctx, { action: 'saveFamilySpirit', familyId: alice.familyId, motto: '勤俭传家', ancestralHome: '绍兴' });
  const adminItem = await env.service.handle(alice.ctx, {
    action: 'addFamilyHallItem',
    familyId: alice.familyId,
    requestId: 'hi_admin_01',
    category: '纪念凭证',
    title: '1980年老毕业证',
    year: 1980
  });
  await assert.rejects(
    env.service.handle(env.ctx('bob'), {
      action: 'addFamilyHallItem',
      familyId: alice.familyId,
      requestId: 'hi_bad_01',
      category: '纪念凭证',
      title: '现行身份证扫描件'
    }),
    { code: 'VALIDATION_ERROR' }
  );
  const bobItem = await env.service.handle(env.ctx('bob'), {
    action: 'addFamilyHallItem',
    familyId: alice.familyId,
    requestId: 'hi_bob_01',
    category: '故居老宅',
    title: '老屋院子'
  });
  // Member cannot delete admin's upload; admin can delete member's upload
  await assert.rejects(
    env.service.handle(env.ctx('bob'), { action: 'deleteFamilyHallItem', familyId: alice.familyId, itemId: adminItem.item.id }),
    { code: 'FORBIDDEN' }
  );
  await env.service.handle(alice.ctx, { action: 'deleteFamilyHallItem', familyId: alice.familyId, itemId: bobItem.item.id });
});

test('8. 亲属四分类与视角切换 + 合并影响预览与冲突拦截 + 伴侣联图（共同子女去重与空间独立）+ 静默协作流水', async () => {
  // Four-way kinship classification & focus switch
  const fam = {
    people: [
      { id: 'me', name: '我', gender: 'male', isSelf: true },
      { id: 'dad', name: '爸爸', gender: 'male' },
      { id: 'sis', name: '姐姐', gender: 'female' },
      { id: 'wife', name: '妻子', gender: 'female' },
      { id: 'fil', name: '岳父', gender: 'male' },
      { id: 'son', name: '儿子', gender: 'male' }
    ],
    edges: [
      { id: 'e1', type: 'parent', source: 'dad', target: 'me', kind: 'birth' },
      { id: 'e2', type: 'parent', source: 'dad', target: 'sis', kind: 'birth' },
      { id: 'e3', type: 'spouse', source: 'me', target: 'wife' },
      { id: 'e4', type: 'parent', source: 'fil', target: 'wife', kind: 'birth' },
      { id: 'e5', type: 'parent', source: 'me', target: 'son', kind: 'birth' }
    ]
  };
  const gMe = graph(fam);
  assert.equal(gMe.kinshipCategory('dad').code, 'direct');
  assert.equal(gMe.kinshipCategory('son').code, 'direct');
  assert.equal(gMe.kinshipCategory('sis').code, 'collateral');
  assert.equal(gMe.kinshipCategory('wife').code, 'spouse');
  assert.equal(gMe.kinshipCategory('fil').code, 'inlaw');
  assert.equal(gMe.kinship('fil'), '岳父');
  // Core-first focusOnly hides sibling and in-law father until expanded; local branch expansion reveals sibling only
  const gCore = graph(fam, { focusOnly: true });
  assert.equal(gCore.hiddenBranchCount, 2);
  assert.equal(gCore.byId.get('dad').hiddenNeighborCount, 1);
  assert.equal(gCore.byId.get('wife').hiddenNeighborCount, 1);
  const gPartial = graph(fam, { focusOnly: true, expandedIds: ['dad'] });
  assert.equal(gPartial.hiddenBranchCount, 1);
  assert.ok(gPartial.nodes.some((n) => n.id === 'sis'));
  assert.ok(!gPartial.nodes.some((n) => n.id === 'fil'));
  // Relative generation labels & exception-only visual labels
  assert.equal(gMe.guides.find((row) => row.level === gMe.focusLevel).relativeLabel, '同辈');
  assert.equal(gMe.guides.find((row) => row.level === gMe.focusLevel - 1).relativeLabel, '父辈');
  assert.equal(gMe.exceptionLabels.length, 0);
  // Switch focus to wife -> fil becomes direct father, dad becomes in-law 公公!
  const gWife = graph(fam, { focusId: 'wife' });
  assert.equal(gWife.kinshipCategory('fil').code, 'direct');
  assert.equal(gWife.kinship('fil'), '父亲');
  assert.equal(gWife.kinshipCategory('dad').code, 'inlaw');
  assert.equal(gWife.kinship('dad'), '公公');

  // Partner linked network with shared child deduplication & independent spaces
  const env = createMockEnv();
  const husband = await env.registerUser('hus', '丈夫', '张家', '张伟');
  const wife = await env.registerUser('wif', '妻子', '王家', '王芳');
  const childA = await env.service.handle(husband.ctx, {
    action: 'createPerson',
    familyId: husband.familyId,
    requestId: 'req_child_a',
    person: { name: '小宝', gender: 'male' },
    relation: { target: husband.personId, label: '儿子' }
  });
  const childB = await env.service.handle(wife.ctx, {
    action: 'createPerson',
    familyId: wife.familyId,
    requestId: 'req_child_b',
    person: { name: '小宝', gender: 'male' },
    relation: { target: wife.personId, label: '儿子' }
  });
  const { code: wifeCode } = await env.service.handle(wife.ctx, { action: 'changeCode', familyId: wife.familyId });
  const reqLink = await env.service.handle(husband.ctx, {
    action: 'requestPartnerLink',
    familyId: husband.familyId,
    personId: husband.personId,
    code: wifeCode,
    partnerPersonName: '王芳'
  });
  await env.service.handle(wife.ctx, {
    action: 'respondPartnerLink',
    linkId: reqLink.link.id,
    approve: true,
    personBId: wife.personId,
    sharedChildPairs: [{ childAId: childA.personId, childBId: childB.personId }]
  });
  const linked = await env.service.handle(husband.ctx, {
    action: 'partnerLinkedTree',
    familyId: husband.familyId,
    linkId: reqLink.link.id
  });
  // Husband + Wife + single deduplicated child = 3 nodes (NOT 4)
  assert.equal(linked.people.length, 3);
  assert.ok(linked.edges.some(e => e.type === 'spouse'));
  // Active partner link list exposes candidate people from both families for shared child pairing UI
  const linkList = await env.service.handle(husband.ctx, { action: 'listPartnerLinks', familyId: husband.familyId });
  assert.equal(linkList.links[0].peopleA.length, 1);
  assert.equal(linkList.links[0].peopleB.length, 1);
  // Both families remain independent (not merged)
  assert.equal((await env.store.get('families', wife.familyId)).mergedInto, undefined);

  // Merge impact preview & conflict detection (claim conflict)
  const { id: mergeId } = await env.service.handle(husband.ctx, {
    action: 'startMerge',
    familyId: husband.familyId,
    code: wifeCode
  });
  await env.service.handle(wife.ctx, {
    action: 'respondMerge',
    id: mergeId,
    approve: true,
    adminId: husband.userId,
    name: '张王一家'
  });
  const impact = await env.service.handle(husband.ctx, {
    action: 'previewMergeImpact',
    id: mergeId,
    pairs: [{ a: husband.personId, b: wife.personId }]
  });
  assert.equal(impact.canConfirm, false);
  assert.equal(impact.conflicts[0].type, 'claim_conflict');
  await assert.rejects(
    env.service.handle(husband.ctx, {
      action: 'confirmMerge',
      id: mergeId,
      pairs: [{ a: husband.personId, b: wife.personId }]
    }),
    { code: 'CONFLICT' }
  );

  // Quiet audit logs recorded for family scope without creating unread red dots
  const logs = await env.service.handle(husband.ctx, { action: 'auditLogs', scope: 'family', familyId: husband.familyId });
  assert.ok(logs.logs.length >= 2);
});
