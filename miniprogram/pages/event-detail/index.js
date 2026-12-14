const { openPage } = require('../../utils/navigation');
const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
const cloud = require('../../services/cloudClient');
const { createPlayer } = require('../../services/audio');
const { eventView } = require('../../utils/events');
const { storyRecordIds, storyPhotoIds, storyRevision } = require('../../services/storyLinks');
const { voiceSources } = require('../../services/guidance');

Page(readablePage({
  data: { event: null, editing: false, isOwner: false, error: '', saveState: '' },
  onLoad(q) {
    this._id = q.id;
    this._personId = q.personId;
    this._token = q.token;
    wx.hideShareMenu();
  },
  async onShow() {
    this._live = true;
    const epoch = this._epoch = (this._epoch || 0) + 1;
    wx.hideShareMenu();
    try {
      if (this._token) {
        this.setData({ event: null, shared: true });
        const { shared } = await cloud.call('resolveShare', { token: this._token });
        if (!shared) throw new Error('分享已变化，请重新打开');
        if (epoch === this._epoch) this.setData({ event: eventView(shared), error: '' });
        return;
      }
      this._personId = this._personId || account.active().personId;
      const context = account.personContext(this._personId);
      this._repo = account.forContext(context);
      if (context.permission !== 'owner' || !this._repo.read().events.some(e => e.id === this._id)) await this._repo.sync();
      if (epoch !== this._epoch) return;
      if (!this.data.editing) this.reload();
      else this.assertEdit();
      this._player = createPlayer(playing => { if (this._live) this.setData({ playing }); },
        err => { if (this._live) this.setData({ error: err.message }); });
    } catch (e) { if (epoch === this._epoch) this.setData({ event: null, isOwner: false, error: e.message }); }
  },
  reload() {
    const state = this._repo.read(), event = state.events.find(e => e.id === this._id);
    if (!event) throw new Error('故事不存在或已撤回');
    const ids = storyRecordIds(event);
    const voiceIds = new Set(ids);
    state.records.filter(r => ids.includes(r.id) && r.guidance).forEach(r =>
      r.guidance.messages.forEach(m => voiceSources(m).forEach(id => voiceIds.add(id))));
    this.setData({ person: state.person, event: eventView(event), peopleLabel: event.people.filter(Boolean).join('、'),
      isOwner: account.canManageStory(account.personContext(state.person.id)) && event.status === 'confirmed',
      photos: storyPhotoIds(state, event), records: ids,
      voices: state.records.filter(r => voiceIds.has(r.id) && r.audioPath).map(r => ({ id: r.id, path: r.audioPath })), error: '' });
  },
  assertEdit() {
    const context = account.personContext(this._personId);
    const current = this._repo.read().events.find(e => e.id === this._id);
    if (this._repo !== account.forContext(context) || !account.canManageStory(context)) throw new Error('只有故事本人可以修改');
    if (!current || current.status !== 'confirmed' || storyRevision(current) !== storyRevision(this.data.event)) throw new Error('故事已变化，请重新核对');
  },
  edit() {
    try { this.assertEdit(); this.setData({ editing: true, editValue: this.data.event, saveState: '' }); }
    catch (e) { this.setData({ error: e.message }); }
  },
  change(e) {
    this.setData({ editValue: e.detail.value, saveState: '尚未保存' });
  },
  save() {
    try {
      this.assertEdit();
      const { title, summary, time, location, people, type, isMilestone } = this.data.editValue;
      this._repo.updateEvent(this._id, { title, summary, time, location, people: people.filter(Boolean), type, isMilestone: !!isMilestone }, storyRevision(this.data.event));
      this.cancel();
      this.setData({ saveState: this._repo.status().label });
      this._repo.sync().then(() => { if (this._live) this.setData({ saveState: this._repo.status().label }); })
        .catch(e => { if (this._live) this.setData({ saveState: e.message }); });
    } catch (e) { this.setData({ error: e.message }); }
  },
  cancel() {
    this.setData({ editing: false, saveState: '' });
    this.reload();
  },
  photosChanged() {
    const current = this._repo.read().events.find(e => e.id === this._id);
    if (current) this.setData({ photos: storyPhotoIds(this._repo.read(), current) });
  },
  choosePhoto() { if (this.data.isOwner) this.selectComponent('#photos').choose(); },
  share() {
    if (this.data.isOwner) openPage(this, { url: '/pages/share-permission/index?personId=' + encodeURIComponent(this._personId) + '&eventId=' + encodeURIComponent(this._id) });
  },
  async syncToFamilyHall() {
    const ev = this.data.event;
    const session = account.snapshot();
    if (!ev || !session || !session.familyId) return;
    try {
      await cloud.call('syncToFamilyHall', {
        familyId: session.familyId,
        requestId: require('../../services/repository').uid('sync'),
        category: '家族大事照',
        title: ev.title,
        description: (ev.summary || '').slice(0, 480),
        year: (ev.time && ev.time.startYear) || null,
        location: ev.location || '',
        photoAssetId: (this.data.photos && this.data.photos[0]) || '',
        personId: this._personId,
        eventId: ev.id
      });
      wx.showToast({ title: '已收入家庭资料库', icon: 'success' });
    } catch (e) {
      this.setData({ error: e.message });
    }
  },
  preview(e) { wx.previewImage({ current: e.currentTarget.dataset.url, urls: this.data.event.photos }); },
  async play(e) {
    if (this.data.playing) { this._player.stop(); return; }
    try { await this._player.play(this.data.voices[e.currentTarget.dataset.index].path, this._personId); }
    catch (err) { if (this._live) this.setData({ error: err.message }); }
  },
  cleanup() {
    this._live = false; this._epoch++;
    if (this._player) { this._player.destroy(); this._player = null; }
    this.setData({ playing: false });
  },
  onHide() { this.cleanup(); },
  onUnload() { this.cleanup(); }
}));
