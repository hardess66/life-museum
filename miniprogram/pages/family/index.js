const { openPage } = require('../../utils/navigation');
const { readablePage } = require('../../services/reading');
const { graph } = require('../../services/relationshipGraph');
const account = require('../../services/account');
const { uid } = require('../../services/repository');
const haptics = require('../../utils/haptics');

Page(
  readablePage({
    data: {
      families: [],
      family: null,
      peopleList: [],
      activeMember: null,
      name: '',
      creating: false,
      showCreate: false,
      error: '',
      loading: false,
      switching: '',
      hasLegacy: false
    },
    onShow() {
      return this.reload();
    },
    async reload() {
      const current = account.snapshot();
      if (!current) {
        wx.reLaunch({ url: '/pages/login/index' });
        return;
      }
      if (Array.isArray(current.families) && !current.families.length) {
        wx.reLaunch({ url: '/pages/register/index' });
        return;
      }
      this.setData({ loading: true, error: '' });
      try {
        this.renderCatalog();
        await account.refresh();
        this.renderCatalog();
      } catch (e) {
        this.setData({ error: e.message || '加载失败，请重试' });
      } finally {
        this.setData({ loading: false });
      }
    },
    renderCatalog() {
      const s = account.snapshot();
      if (!s) return;
      const selected =
        s.families.find((x) => x.id === this._familyId) ||
        s.families.find((x) => x.id === s.familyId) ||
        s.families[0] ||
        null;
      const active = account.active() || {};
      let peopleList = [];
      if (selected) {
        const g = graph(selected);
        peopleList = selected.people.map((p) => {
          const kin = g.kinship(p.id);
          const cat = g.kinshipCategory(p.id);
          const birth = p.birthYear ? p.birthYear + '年生' : '';
          const story = p.permission === 'none'
            ? '已在族谱中'
            : p.nodeCount
              ? p.nodeCount + ' 篇故事'
              : (p.person && p.person.occupation) || '故事待记录';
          return {
            ...p,
            initial: p.name.slice(0, 1),
            avatar: p.avatar || (p.person && p.person.avatar) || '',
            kin: p.isSelf ? '本人' : kin,
            kinCategory: cat.code,
            isActive: selected.id === active.familyId && p.id === active.personId,
            metaText: [birth, story].filter(Boolean).join(' · ')
          };
        });
      }
      this._familyId = selected && selected.id;
      this.setData({
        families: s.families,
        family: selected,
        peopleList,
        hasLegacy: !!account.legacy()
      });
    },
    family(e) {
      haptics.tap();
      this._familyId = e.currentTarget.dataset.id;
      this.renderCatalog();
    },
    name(e) {
      this.setData({ name: e.detail.value });
    },
    toggleCreate() {
      this.setData({ showCreate: !this.data.showCreate });
    },
    async create() {
      if (this.data.creating) return;
      this.setData({ creating: true, error: '' });
      this._createRequest = this._createRequest || uid('request');
      try {
        this._familyId = await account.createFamily(this.data.name, this._createRequest);
        this._createRequest = null;
        this.setData({ name: '', showCreate: false });
        this.renderCatalog();
      } catch (e) {
        this.setData({ error: e.message });
      } finally {
        this.setData({ creating: false });
      }
    },
    openFamilyPage(e) {
      const page = e.currentTarget.dataset.page;
      openPage(this, { url: '/pages/' + page + '/index?familyId=' + this.data.family.id });
    },
    join() {
      openPage(this, { url: '/pages/family-join/index' });
    },
    collaboration() {
      if (this.data.family) openPage(this, { url: '/pages/collaboration/index?familyId=' + this.data.family.id });
    },
    add() {
      if (this.data.family) openPage(this, { url: '/pages/profile/index?create=1&familyId=' + this.data.family.id });
    },
    tapMember(e) {
      const id = e.currentTarget.dataset.id;
      const member = (this.data.peopleList || []).find((p) => p.id === id);
      if (!member) return;
      haptics.tap();
      this.setData({ activeMember: member });
    },
    closeMember() {
      this.setData({ activeMember: null });
    },
    blockTouch() {},
    async goMember(e) {
      const member = this.data.activeMember;
      const target = e.currentTarget.dataset.target;
      if (!member || this.data.switching) return;
      if (target === 'relations') {
        this.setData({ activeMember: null });
        openPage(this, { url: '/pages/relations/index?familyId=' + this.data.family.id });
        return;
      }
      this.setData({ switching: member.id, error: '' });
      try {
        await account.select(this.data.family.id, member.id);
        this.setData({ activeMember: null });
        wx.reLaunch({ url: target === 'museum' ? '/pages/museum/index' : '/pages/life/index' });
      } catch (err) {
        this.setData({ error: err.message });
      } finally {
        this.setData({ switching: '' });
      }
    },
    importLegacy() {
      if (this.data.family) openPage(this, { url: '/pages/sync/index?familyId=' + this.data.family.id });
    }
  })
);
