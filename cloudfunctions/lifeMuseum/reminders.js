const { failure } = require('./shared/services/operations');
const { permissionFor } = require('./permissions');
function configuration(env = process.env) {
  const templateId = (env.REMINDER_TEMPLATE_ID || '').trim(), titleKey = env.REMINDER_TITLE_KEY || '', timeKey = env.REMINDER_TIME_KEY || '';
  const enabled = !!templateId && /^thing\d+$/.test(titleKey) && /^time\d+$/.test(timeKey);
  return { templateId: enabled ? templateId : null, titleKey, timeKey, state: ['formal', 'trial', 'developer'].includes(env.REMINDER_STATE) ? env.REMINDER_STATE : 'formal' };
}
const checkpoint = e => JSON.stringify([e.followupRevision || 0, e.nextQuestion || '', (e.supplements || []).map(p => p.id)]);
const dateLabel = time => new Date(time + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
function createReminders({ store, access, stateFor, media, id, config = configuration(), now = Date.now }) {
  async function target(userId, personId, eventId) {
    const { head, member } = await access(userId, personId);
    if (!['owner', 'contribute'].includes(member.permission)) failure('FORBIDDEN', '没有继续讲述的权限');
    const state = await stateFor(head), event = state.events.find(e => e.id === eventId && e.status === 'confirmed');
    if (!event) failure('NOT_FOUND', '故事已撤回或不存在');
    return { head, event, member };
  }
  async function valid(row) {
    try {
      const { head, event, member } = await target(row.userId, row.personId, row.eventId);
      return row.checkpoint === checkpoint(event) && row.ownerId === (head.ownerId || '') && row.epoch === (head.reminderEpoch || 0) && row.grantVersion === ((member.grantVersions || {})[head.id] || 0);
    } catch (e) { if (['NOT_FOUND', 'FORBIDDEN'].includes(e.code)) return false; throw e; }
  }
  const publicRow = row => ({ id: row.id, eventId: row.eventId, dueAt: row.dueAt, channel: row.channel, status: row.status === 'sending' && now() - row.attemptedAt > 120000 ? 'unknown' : row.status, sentAt: row.sentAt || null });
  async function schedule(userId, context, data) {
    const { head, event } = await target(userId, data.personId, data.eventId);
    if (!Number.isSafeInteger(data.dueAt) || data.dueAt < now() + 60000 || data.dueAt > now() + 366 * 86400000) failure('VALIDATION_ERROR', '请选择一分钟以后、一年以内的时间');
    if (typeof data.requestId !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(data.requestId)) failure('VALIDATION_ERROR', '提醒标识不正确');
    const channel = data.channel;
    if (!['in_app', 'wechat'].includes(channel)) failure('VALIDATION_ERROR', '提醒方式不正确');
    if (channel === 'wechat' && (!config.templateId || data.templateId !== config.templateId || data.subscription !== 'accept')) failure('VALIDATION_ERROR', '微信通知未获授权，请选择站内提醒');
    const key = id('reminder', userId + ':' + head.id + ':' + event.id);
    return store.transaction(async tx => {
      const old = await tx.get('reminders', key), current = await tx.get('people', head.id), member = await tx.get('memberships', id('membership', head.familyId + ':' + userId));
      if (!current || current.revision !== head.revision || current.purgeRecord) failure('CONFLICT', '故事已变化，请重新设置提醒');
      if (!['owner', 'contribute'].includes(permissionFor(member, current, userId))) failure('FORBIDDEN', '没有设置提醒的权限');
      if (old && old.requestId === data.requestId) {
        if (old.dueAt !== data.dueAt || old.channel !== channel) failure('OPERATION_REUSED', '请重新设置提醒');
        return publicRow(old);
      }
      if (old && old.status === 'sending' && now() - old.attemptedAt < 120000) failure('CONFLICT', '通知正在发送，请稍后再设置');
      const row = { id: key, userId, openid: context.OPENID, personId: head.id, eventId: event.id, checkpoint: checkpoint(event), ownerId: head.ownerId || '', epoch: head.reminderEpoch || 0,
        grantVersion: (member.grantVersions || {})[head.id] || 0, dueAt: data.dueAt, channel, templateId: channel === 'wechat' ? config.templateId : null, requestId: data.requestId, status: 'pending', createdAt: now() };
      await tx.set('reminders', key, row); return publicRow(row);
    });
  }
  async function list(userId, data) {
    await access(userId, data.personId);
    const rows = await store.all('reminders', { userId, personId: data.personId }), result = [];
    for (const row of rows) {
      if (!await valid(row)) { await cancelRow(row); continue; }
      if (!['cancelled', 'completed'].includes(row.status)) result.push(publicRow(row));
    }
    return { templateId: config.templateId, reminders: result.sort((a, b) => a.dueAt - b.dueAt) };
  }
  async function cancelRow(row) {
    return store.transaction(async tx => {
      const current = await tx.get('reminders', row.id);
      if (current && current.requestId === row.requestId) { current.status = 'cancelled'; delete current.openid; delete current.checkpoint; await tx.set('reminders', row.id, current); }
    });
  }
  async function cancel(userId, data) {
    const key = id('reminder', userId + ':' + data.personId + ':' + data.eventId), row = await store.get('reminders', key);
    if (row) await cancelRow(row);
    return { cancelled: true };
  }
  async function sweep() {
    const rows = await store.dueReminders(now(), 30), results = [];
    for (const row of rows) {
      try {
        if (!await valid(row)) { await cancelRow(row); results.push({ id: row.id, status: 'cancelled' }); continue; }
        const claimed = await store.transaction(async tx => {
          const current = await tx.get('reminders', row.id);
          if (!current || current.status !== 'pending' || current.requestId !== row.requestId || current.dueAt > now()) return false;
          current.status = row.channel === 'wechat' ? 'sending' : 'due'; current.attemptedAt = now(); await tx.set('reminders', row.id, current); return true;
        });
        if (!claimed || row.channel !== 'wechat') continue;
        // The provider has no idempotency key. Never automatically retry an ambiguous send.
        const latest = await store.get('reminders', row.id);
        if (!latest || latest.status !== 'sending' || latest.requestId !== row.requestId || !await valid(row)) { await cancelRow(row); continue; }
        let status = 'sent', errorCode = '';
        try {
          if (!config.templateId || config.templateId !== row.templateId) { const e = new Error('template changed'); e.errCode = 'TEMPLATE_CHANGED'; throw e; }
          const result = await media.sendReminder({ touser: row.openid, templateId: row.templateId, page: 'pages/login/index?reminder=' + row.id, miniprogramState: config.state, lang: 'zh_CN',
            data: { [config.titleKey]: { value: '继续记录一段往事' }, [config.timeKey]: { value: dateLabel(row.dueAt) } } });
          if (!result || result.errCode !== 0) { const e = new Error('send failed'); if (result && result.errCode) e.errCode = result.errCode; throw e; }
        } catch (e) { errorCode = String(e.errCode || e.code || 'UNKNOWN'); status = e.errCode ? 'failed' : 'unknown'; }
        await store.transaction(async tx => {
          const current = await tx.get('reminders', row.id);
          if (current && current.status === 'sending' && current.requestId === row.requestId) { current.status = status; current.errorCode = errorCode; if (status === 'sent') current.sentAt = now(); await tx.set('reminders', row.id, current); }
        });
        results.push({ id: row.id, status });
      } catch (e) { results.push({ id: row.id, status: 'deferred', code: e.code || 'ERROR' }); }
    }
    return { results };
  }
  async function clearInvalid(personId) { for (const row of await store.all('reminders', { personId })) if (!await valid(row)) await cancelRow(row); }
  async function resolve(userId, data) {
    const row = await store.get('reminders', data.reminderId);
    if (!row || row.userId !== userId || ['cancelled', 'completed'].includes(row.status) || !await valid(row)) failure('NOT_FOUND', '提醒已取消或故事不可访问');
    const { head } = await target(userId, row.personId, row.eventId); return { personId: row.personId, familyId: head.familyId, eventId: row.eventId };
  }
  async function notifications(userId) {
    const result = [];
    for (const row of await store.all('reminders', { userId })) {
      if (row.dueAt > now() || ['cancelled', 'completed'].includes(row.status)) continue;
      if (!await valid(row)) { await cancelRow(row); continue; }
      const { head, event } = await target(userId, row.personId, row.eventId);
      result.push({ ...publicRow(row), title: event.title, personName: head.person.name, read: !!row.readAt });
    }
    return { notifications: result.sort((a, b) => b.dueAt - a.dueAt) };
  }
  async function readNotifications(userId, data) {
    if (!Array.isArray(data.items) || data.items.length > 100) failure('VALIDATION_ERROR', '通知标识不正确');
    for (const item of data.items) {
      if (!item || typeof item.id !== 'string' || !Number.isSafeInteger(item.dueAt)) failure('VALIDATION_ERROR', '通知标识不正确');
      await store.transaction(async tx => {
        const row = await tx.get('reminders', item.id);
        if (row && row.userId === userId && row.dueAt === item.dueAt && row.dueAt <= now() && !row.readAt) await tx.set('reminders', row.id, { ...row, readAt: now() });
      });
    }
    return { read: true };
  }
  return { schedule, list, cancel, sweep, clearInvalid, resolve, notifications, readNotifications };
}
module.exports = { createReminders, configuration, checkpoint };
