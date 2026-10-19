const { openPage } = require('../../utils/navigation');
const { readablePage } = require('../../services/reading');
const { guard, openRecord } = require('../../utils/page');
const { groupEvents } = require('../../utils/events');
const account = require('../../services/account');
const { TOPICS, latestGuided, topicFor } = require('../../services/guidance');
const { updateView, eventCards } = require('../../utils/view');
Page(readablePage({
  data: { person: null, count: 0, dated: [], undated: [], error: '', topics: TOPICS, resume: null, showTopics: false },
  onShow() { this.reload(); if (this._unsubscribe) this._unsubscribe(); this._unsubscribe = account.subscribe(() => { clearTimeout(this._reloadTimer); this._reloadTimer = setTimeout(() => this.reload(), 80); }); try { account.getRepository().sync().catch(() => {}); } catch (e) {} },
  onHide() { clearTimeout(this._reloadTimer); if (this._unsubscribe) this._unsubscribe(); this._unsubscribe = null; },
  onUnload() { this.onHide(); },
  reload() {
    try {
      const s = guard(); if (!s) return;
      const session = account.snapshot(), family = session && session.families.find(f => f.id === session.familyId);
      const events = s.events.filter(e => e.status === 'confirmed'), last = latestGuided(s.records);
      const answer = last && last.guidance.messages.filter(m => m.role === 'user').pop();
      const resume = last ? { id: last.id, topic: topicFor(last.guidance.topic).label, draft: !!last.guidance.draft.trim(), snippet: (last.guidance.draft.trim() || answer && answer.content || last.currentText).replace(/\s+/g, ' ').slice(0, 100) } : null;
      const recent = events.slice().sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 3);
      const grouped = groupEvents(recent);
      updateView(this, { person: s.person, familyName: family && family.name || '我的家族', initial: s.person.name.slice(0, 1), count: events.length, syncLabel: getRepositoryStatus(), resume, error: '', dated: eventCards(grouped.dated), undated: eventCards(grouped.undated) });
    } catch (e) { this.setData({ error: e.message }); }
  },
  begin() { if (this.data.resume) this.continueChat(); else openPage(this, { url: '/pages/guided/index?topic=everyday&input=voice' }); },
  toggleTopics() { this.setData({ showTopics: !this.data.showTopics }); },
  chat(e) { const topic = e && e.currentTarget.dataset.topic || 'everyday'; openPage(this, { url: '/pages/guided/index?topic=' + topic }); },
  continueChat() { if (this.data.resume) openPage(this, { url: '/pages/guided/index?id=' + this.data.resume.id }); },
  write() { openRecord(null, 'text', this); }, speak() { openRecord(null, 'voice', this); }, records() { openPage(this, { url: '/pages/records/index' }); },
  detail(e) { openPage(this, { url: '/pages/event-detail/index?id=' + e.currentTarget.dataset.id }); },
  profile() { openPage(this, { url: '/pages/profile/index' }); },
  family() { openPage(this, { url: '/pages/family/index' }); },
  sync() { openPage(this, { url: '/pages/sync/index' }); }
}));
function getRepositoryStatus() { try { return account.getRepository().status().label; } catch (e) { return '等待同步'; } }
