const cloud = require('./cloudClient');
const account = require('./account');
const labels = { pending: '等待提醒', due: '已到时间', sending: '发送中', sent: '微信已发送', failed: '微信发送失败', unknown: '微信发送结果待确认' };
function dateParts(at) { const text = new Date(at + 8 * 3600000).toISOString(); return { date: text.slice(0, 10), time: text.slice(11, 16) }; }
function view(row, state) {
  const event = state.events.find(e => e.id === row.eventId), date = dateParts(row.dueAt);
  return { ...row, title: event ? event.title : '一段往事', question: event && event.nextQuestion || '继续补充这段故事', when: date.date + ' ' + date.time,
    statusLabel: row.channel === 'in_app' && row.dueAt <= Date.now() ? '已到时间' : labels[row.status] || '等待提醒', channelLabel: row.channel === 'wechat' ? '微信通知' : '站内提醒' };
}
async function list() { const repo = account.getRepository(), personId = repo.read().person.id; const result = await cloud.call('reminderList', { personId }); if (repo !== account.getRepository()) throw new Error('当前档案已变化'); return { ...result, reminders: result.reminders.map(r => view(r, repo.read())) }; }
module.exports = { dateParts, list };
