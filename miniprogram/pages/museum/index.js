const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
const cloud = require('../../services/cloudClient');
const { openPage } = require('../../utils/navigation');
const { familyTimeline, featured } = require('../../services/museum');
const { graph } = require('../../services/relationshipGraph');
const { createPlayer } = require('../../services/audio');
const { uid } = require('../../services/repository');
const { modal } = require('../../utils/page');
const haptics = require('../../utils/haptics');

const MOOD_TAGS = ['暖心', '幽默', '坚韧', '手艺', '关爱', '难忘'];

Page(readablePage({
  data: {
    view: 'mine',
    mode: 'timeline',
    filterPersonId: '',
    familyTabs: [],
    showHomeLink: false,
    cards: [],
    moments: [],
    momentsLoading: false,
    showMomentForm: false,
    momentContent: '',
    momentRole: '',
    defaultMomentRole: '',
    editingMomentRole: false,
    moodTags: MOOD_TAGS,
    momentMood: '暖心',
    momentBusy: false,
    playingCardKey: '',
    memorialPerson: null,
    activePersonId: '',
    activeFamilyId: '',
    showQuickMenu: false,
    loading: true,
    error: '',
    hasMore: false
  },
  onLoad(q) {
    if (q && q.tab === 'moments') this.setData({ mode: 'moments' });
    if (q && q.create === '1') this._openMomentOnShow = true;
    if (q && q.view === 'family') this.setData({ view: 'family' });
    if (q && q.personId) this._requestedPersonId = q.personId;
  },
  onShow() {
    this._live = true;
    this.setData({ showHomeLink: getCurrentPages().length <= 1 });
    this._player = createPlayer(
      (playing) => {
        if (this._live && !playing) this.setData({ playingCardKey: '' });
      },
      (err) => {
        if (this._live) this.setData({ playingCardKey: '', error: err.message });
      }
    );
    this.reload();
  },
  onHide() {
    this._live = false;
    this._epoch++;
    if (this._player) { this._player.destroy(); this._player = null; }
    this.setData({ playingCardKey: '' });
  },
  onUnload() {
    this._live = false;
    this._epoch++;
    if (this._player) { this._player.destroy(); this._player = null; }
  },
  switchView(e) {
    const view = e.currentTarget.dataset.view;
    if (view === this.data.view) return;
    haptics.tap();
    this.setData({ view, filterPersonId: '', error: '' });
    this.reload();
  },
  switchMode(e) {
    const mode = e.currentTarget.dataset.mode;
    if (mode === this.data.mode) return;
    haptics.tap();
    this.setData({ mode, error: '' });
    if (mode === 'moments') this.loadMoments();
  },
  filterPerson(e) {
    const id = e.currentTarget.dataset.id || '';
    if (id === this.data.filterPersonId) return;
    haptics.tap();
    this.setData({ filterPersonId: id });
    this._limit = 12;
    this.render();
    this.updateMemorialHeader();
    if (this.data.mode === 'moments') this.loadMoments();
  },
  targetPersonId() {
    if (this.data.view === 'family' && this.data.filterPersonId) return this.data.filterPersonId;
    return this.data.activePersonId;
  },
  updateMemorialHeader() {
    const targetId = this.targetPersonId();
    const state = (this._visibleStates || []).find(s => s.person && s.person.id === targetId);
    const p = state && state.person;
    if (p && p.deceased) {
      const span = [p.birthDate || p.birthYear || '', p.deathDate || p.deathYear || ''].filter(Boolean).join(' — ');
      this.setData({
        memorialPerson: {
          id: p.id,
          name: p.name,
          span,
          occupation: p.occupation || '',
          birthPlace: p.birthPlace || '',
          identityTags: p.identityTags || [],
          bio: p.bio || ''
        }
      });
    } else {
      this.setData({ memorialPerson: null });
    }
  },
  applyStates(visible, family) {
    this._visibleStates = visible;
    this._feedbackCache = this._feedbackCache || new Map();
    this._allCards = familyTimeline(visible).map(c => ({
      ...c,
      ...((this._feedbackCache.get(c.personId) || {})[c.id] || {})
    }));
    const familyTabs = this.data.view === 'family' && visible.length > 1
      ? visible.map(s => ({
          id: s.person.id,
          name: s.person.name,
          initial: s.person.name.slice(0, 1),
          avatar: s.person.avatar || '',
          deceased: !!s.person.deceased
        }))
      : [];
    const feature = featured(visible.map(s => s.person), family.anniversaries, visible.flatMap(s => s.events));
    const activePersonId =
      (this._requestedPersonId && visible.some(s => s.person.id === this._requestedPersonId) && this._requestedPersonId) ||
      (visible[0] && visible[0].person.id) ||
      account.active().personId;
    this.setData({
      activePersonId,
      activeFamilyId: family.id,
      familyTabs,
      filterPersonId: familyTabs.some(t => t.id === this.data.filterPersonId) ? this.data.filterPersonId : '',
      featureTitle: feature.personId || feature.eventId ? feature.title : ''
    });
    this.updateMemorialHeader();
    if (this._openMomentOnShow) {
      this._openMomentOnShow = false;
      this.setData({ mode: 'moments', showMomentForm: true });
      this.loadMoments();
    } else if (this.data.mode === 'moments') {
      this.loadMoments();
    }
  },
  async reload() {
    const epoch = this._epoch = (this._epoch || 0) + 1;
    this._feedbackCache = this._feedbackCache || new Map();
    this._urlCache = this._urlCache || new Map();
    try {
      const session = account.snapshot(), context = account.active();
      const family = session.families.find(f => f.id === context.familyId);
      const people = family.people.filter(p => p.permission !== 'none' && (this.data.view === 'mine' ? p.id === context.personId : p.id !== context.personId));

      const localStates = people.map(p => {
        try {
          const s = account.forContext(account.personContext(p.id)).read();
          return s && s.person ? s : null;
        } catch (e) { return null; }
      }).filter(Boolean);

      this._limit = this._limit || 12;
      if (localStates.length) {
        this.applyStates(localStates, family);
        this.setData({ loading: false, error: '' });
        this.render();
      } else {
        this.setData({ cards: [], familyTabs: [], featureTitle: '', loading: true, error: '', hasMore: false });
      }

      const errors = [];
      const states = await Promise.all(people.map(async p => {
        const repo = account.forContext(account.personContext(p.id));
        try { await repo.sync(); }
        catch (e) { errors.push(p.name + '：' + e.message); if (p.permission !== 'owner' || e.code === 'FORBIDDEN') return null; }
        const state = repo.read();
        if (!state.person) return null;
        try {
          const result = await cloud.call('museumFeedback', { personId: p.id });
          this._feedbackCache.set(p.id, result.counts || {});
        } catch (e) { errors.push(p.name + '：' + e.message); if (e.code === 'FORBIDDEN') return null; }
        return state;
      }));
      if (epoch !== this._epoch) return;
      this._images = this._images || new Map();
      const visible = states.filter(Boolean);
      this.applyStates(visible, family);
      this.setData({ error: errors.join('\n'), loading: false });
      this.render();
    } catch (e) {
      if (epoch === this._epoch) this.setData({ loading: false, error: e.message, cards: [], hasMore: false });
    }
  },
  render() {
    const epoch = this._epoch;
    this._images = this._images || new Map();
    this._urlCache = this._urlCache || new Map();
    const filtered = this.data.filterPersonId
      ? (this._allCards || []).filter(c => c.personId === this.data.filterPersonId)
      : (this._allCards || []);
    let prevGroup = '';
    this._cards = filtered.map(c => {
      const group = c.undated ? '年份待补充' : Math.floor(c.time.startYear / 10) * 10 + ' 年代';
      const heading = group !== prevGroup ? group : '';
      prevGroup = group;
      return { ...c, heading };
    }).map((c, idx, arr) => {
      const urls = (c.photos || []).map(id => this._urlCache.get(id) || '');
      const loaded = urls.map(Boolean);
      return {
        ...c,
        urls,
        loaded,
        likeLabel: (c.likeNames || []).join('、'),
        firstInGroup: !!c.heading || idx === 0,
        lastInGroup: idx === arr.length - 1 || !!arr[idx + 1].heading
      };
    });
    const cards = this._cards.slice(0, this._limit);
    this.setData({ cards, hasMore: this._cards.length > cards.length });
    cards.forEach((c, i) => c.photos.forEach((id, j) => {
      if (this._urlCache.has(id)) return;
      if (!this._images.has(id)) this._images.set(id, cloud.call('assetURL', { assetId: id }));
      this._images.get(id).then(({ url }) => {
        this._urlCache.set(id, url);
        if (epoch === this._epoch && this.data.cards[i] && this.data.cards[i].key === c.key) {
          this.setData({ ['cards[' + i + '].urls[' + j + ']']: url });
        }
      }).catch(() => { if (epoch === this._epoch) this._images.delete(id); });
    }));
  },
  async playCardVoice(e) {
    const idx = e.currentTarget.dataset.index;
    const card = this.data.cards[idx];
    if (!card || !card.voicePaths || !card.voicePaths.length) return;
    haptics.tap();
    if (this.data.playingCardKey === card.key) {
      if (this._player) this._player.stop();
      this.setData({ playingCardKey: '' });
      return;
    }
    this.setData({ playingCardKey: card.key, error: '' });
    try {
      await this._player.play(card.voicePaths[0], card.personId);
    } catch (err) {
      if (this._live) this.setData({ playingCardKey: '', error: err.message });
    }
  },
  async loadMoments() {
    const personId = this.targetPersonId();
    if (!personId) return;
    this.setData({ momentsLoading: true });
    try {
      const res = await cloud.call('listMoments', { personId });
      if (this._live) this.setData({ moments: res.moments || [] });
    } catch (e) {
      if (this._live) this.setData({ error: e.message });
    } finally {
      if (this._live) this.setData({ momentsLoading: false });
    }
  },
  toggleMomentForm() {
    const next = !this.data.showMomentForm;
    const defaultMomentRole = next ? this.resolveDefaultMomentRole() : this.data.defaultMomentRole;
    this.setData({ showMomentForm: next, defaultMomentRole, editingMomentRole: false, error: '' });
  },
  toggleRoleEdit() {
    this.setData({ editingMomentRole: !this.data.editingMomentRole });
  },
  resolveDefaultMomentRole() {
    const session = account.snapshot();
    const fam = session && (session.families || []).find(f => f.id === (this.data.activeFamilyId || session.familyId));
    const targetId = this.targetPersonId();
    if (!fam || !targetId) return '';
    const self = (fam.people || []).find(p => p.isSelf);
    if (!self) return '';
    if (self.id === targetId) return '本人';
    try {
      const g = graph(fam, { focusId: targetId });
      return g.kinship(self.id, targetId) || '';
    } catch (e) {
      return '';
    }
  },
  inputMoment(e) {
    this.setData({ [e.currentTarget.dataset.field]: e.detail.value });
  },
  pickMood(e) {
    this.setData({ momentMood: e.currentTarget.dataset.mood });
  },
  async saveMoment() {
    const personId = this.targetPersonId();
    if (!personId || this.data.momentBusy) return;
    const content = String(this.data.momentContent || '').trim();
    if (!content) {
      this.setData({ error: '请写下对 TA 的一个温暖瞬间或印象' });
      return;
    }
    this.setData({ momentBusy: true, error: '' });
    try {
      await cloud.call('createMoment', {
        personId,
        requestId: uid('moment'),
        content,
        authorRole: String(this.data.momentRole || '').trim() || this.data.defaultMomentRole || '',
        moodTag: this.data.momentMood
      });
      this.setData({ momentContent: '', momentRole: '', editingMomentRole: false, showMomentForm: false });
      await this.loadMoments();
      wx.showToast({ title: '已贴上印象墙', icon: 'success' });
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this.setData({ momentBusy: false });
    }
  },
  async deleteMoment(e) {
    const personId = this.targetPersonId();
    const momentId = e.currentTarget.dataset.id;
    const ok = await modal({ title: '删除这条温暖瞬间？', confirmColor: '#a33c37' });
    if (!ok.confirm) return;
    try {
      await cloud.call('deleteMoment', { personId, momentId });
      await this.loadMoments();
    } catch (err) {
      this.setData({ error: err.message });
    }
  },
  openQuickMenu() {
    haptics.tap();
    this.setData({ showQuickMenu: true });
  },
  closeQuickMenu() {
    this.setData({ showQuickMenu: false });
  },
  blockTouch() {},
  quickAction(e) {
    const action = e.currentTarget.dataset.action;
    this.setData({ showQuickMenu: false });
    const personId = this.targetPersonId();
    const familyId = this.data.activeFamilyId || (account.snapshot() && account.snapshot().familyId) || '';
    if (action === 'moment') {
      this.setData({ mode: 'moments', showMomentForm: true });
      this.loadMoments();
    } else if (action === 'memorial') {
      openPage(this, { url: '/pages/memorials/index?personId=' + encodeURIComponent(personId) + '&create=1' });
    } else if (action === 'milestone') {
      openPage(this, { url: '/pages/editor/index' });
    } else if (action === 'voice') {
      openPage(this, { url: '/pages/voice-box/index?personId=' + encodeURIComponent(personId) + '&familyId=' + encodeURIComponent(familyId) });
    } else if (action === 'relation') {
      const session = account.snapshot();
      const family = session && session.families.find(f => f.id === familyId);
      const isAdmin = family && (family.adminId ? family.adminId === session.user.id : family.role === 'owner');
      if (!isAdmin) {
        this.setData({ error: '只有家庭管理员可以添加家人关系' });
        return;
      }
      openPage(this, { url: '/pages/profile/index?create=1&familyId=' + encodeURIComponent(familyId) });
    }
  },
  openSubFeature(e) {
    const page = e.currentTarget.dataset.page;
    const personId = this.targetPersonId();
    const familyId = this.data.activeFamilyId || (account.snapshot() && account.snapshot().familyId) || '';
    const query = page === 'family-hall'
      ? '?familyId=' + encodeURIComponent(familyId)
      : '?personId=' + encodeURIComponent(personId) + '&familyId=' + encodeURIComponent(familyId);
    openPage(this, { url: '/pages/' + page + '/index' + query });
  },
  imageLoaded(e) {
    const { index, photo } = e.currentTarget.dataset;
    if (this.data.cards[index] && (!this.data.cards[index].loaded || !this.data.cards[index].loaded[photo])) {
      this.setData({ ['cards[' + index + '].loaded[' + photo + ']']: true });
    }
  },
  onReachBottom() { if (this.data.hasMore) { this._limit += 12; this.render(); } },
  detail(e) {
    const { person, id } = e.currentTarget.dataset;
    openPage(this, { url: '/pages/event-detail/index?id=' + encodeURIComponent(id) + '&personId=' + encodeURIComponent(person) });
  },
  async like(e) {
    const c = this.data.cards[e.currentTarget.dataset.index], epoch = this._epoch;
    if (!c) return;
    this._liking = this._liking || new Set();
    if (this._liking.has(c.key)) return;
    this._liking.add(c.key);
    haptics.tap();

    const source = (this._allCards || []).find(row => row.key === c.key);
    const snapshot = source ? { liked: source.liked, likeCount: source.likeCount || 0, likeNames: (source.likeNames || []).slice() } : null;
    const nextLiked = !c.liked;
    const session = account.snapshot();
    const myName = (session && session.user && session.user.nickname) || '我';

    if (source) {
      const names = (source.likeNames || []).filter(n => n !== myName);
      if (nextLiked) names.push(myName);
      Object.assign(source, {
        liked: nextLiked,
        likeCount: Math.max(0, (source.likeCount || 0) + (nextLiked ? 1 : -1)),
        likeNames: names,
        justLiked: nextLiked
      });
      const personFeedback = Object.assign({}, this._feedbackCache.get(c.personId) || {});
      personFeedback[c.id] = Object.assign({}, personFeedback[c.id] || {}, {
        liked: source.liked,
        likeCount: source.likeCount,
        likeNames: source.likeNames
      });
      this._feedbackCache.set(c.personId, personFeedback);
      this.render();
    }

    try {
      const result = await cloud.call('likeStory', { personId: c.personId, eventId: c.id, liked: nextLiked });
      if (epoch === this._epoch && source) {
        Object.assign(source, result, { justLiked: false });
        const personFeedback = Object.assign({}, this._feedbackCache.get(c.personId) || {});
        personFeedback[c.id] = Object.assign({}, personFeedback[c.id] || {}, result);
        this._feedbackCache.set(c.personId, personFeedback);
        this.render();
      }
    } catch (err) {
      if (epoch === this._epoch) {
        if (source && snapshot) {
          Object.assign(source, snapshot, { justLiked: false });
          this.render();
        }
        this.setData({ error: err.message });
      }
    } finally {
      this._liking.delete(c.key);
    }
  },
  begin() {
    const pages = getCurrentPages();
    if (pages.length > 1 && pages[pages.length - 2].route === 'pages/life/index') wx.navigateBack();
    else openPage(this, { url: '/pages/life/index' });
  }
}));
