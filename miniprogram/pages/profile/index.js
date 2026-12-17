const { readablePage } = require('../../services/reading');
const { getRepository, uid } = require('../../services/repository');
const account = require('../../services/account');
const cloud = require('../../services/cloudClient');
const api = require('../../services/apiClient');
const { openPage } = require('../../utils/navigation');
const { checkPrivateMemoSafe } = require('../../services/sensitiveGuard');
const { options, kinds, kindValues, genders, genderValues } = require('../../services/relationshipOptions');
const haptics = require('../../utils/haptics');

const PRESET_TAGS = ['教师', '木匠', '工人', '农民', '医生', '军人', '工程师', '慈父', '慈母', '手艺人', '创业者', '热心邻里'];
const MEMO_CATEGORIES = ['文稿存放', '保单线索', '纪念账号', '其他线索'];

Page(
  readablePage({
    data: {
      creating: false,
      createStep: 1,
      showKindChoice: false,
      showMoreFields: false,
      basicOpen: true,
      basicExtraOpen: false,
      bioOpen: false,
      people: [],
      targetIndex: 0,
      options,
      relationIndex: -1,
      kinds,
      kindIndex: 0,
      genders,
      genderIndex: 0,
      deceased: false,
      name: '',
      birthDate: '',
      deathDate: '',
      birthPlace: '',
      occupation: '',
      customKinship: '',
      identityTags: [],
      presetTags: PRESET_TAGS.map((label) => ({ label, selected: false })),
      customTag: '',
      bio: '',
      storyCount: 0,
      draftingBio: false,
      memoVisible: false,
      memoOpen: false,
      memoCanEdit: false,
      memoItems: [],
      memoCategories: MEMO_CATEGORIES,
      memoCategoryIndex: 0,
      memoTitle: '',
      memoClue: '',
      memoCandidates: [],
      memoManagerIndex: 0,
      memoBusy: false,
      memoError: '',
      auditOpen: false,
      auditLogs: [],
      busy: false,
      error: ''
    },
    onLoad(q) {
      const session = account.snapshot();
      if (!session) {
        wx.reLaunch({ url: '/pages/login/index' });
        return;
      }
      this._creating = q.create === '1';
      this._familyId = q.familyId || session.familyId;
      if (this._creating) {
        const family = session.families.find((f) => f.id === this._familyId);
        if (!family || (family.adminId ? family.adminId !== session.user.id : family.role !== 'owner')) {
          this.setData({ blocked: true, error: '只有家庭管理员可以添加家人' });
          return;
        }
        const placeholder = (family.treePlaceholders || []).find((p) => p.id === q.placeholder);
        this._placeholder = placeholder && placeholder.id;
        const relationIndex = options.indexOf(q.label);
        const impliedGender = ['父亲', '儿子'].includes(q.label)
          ? 'male'
          : ['母亲', '女儿'].includes(q.label)
            ? 'female'
            : '';
        // If relation is pre-chosen (from node quick action) or filling placeholder, skip directly to step 2 (name)
        const createStep = placeholder || relationIndex >= 0 || !family.people.length ? 2 : 1;
        this.setData({
          creating: true,
          createStep,
          showMoreFields: false,
          placeholder: !!placeholder,
          people: family.people,
          relationIndex,
          genderIndex: Math.max(0, genderValues.indexOf(placeholder ? placeholder.gender : impliedGender)),
          targetIndex: Math.max(
            0,
            family.people.findIndex((p) => p.id === (q.relationTo || session.personId))
          )
        });
      } else {
        try {
          const state = getRepository().read();
          const p = state.person;
          this._personId = p.id;
          const tags = Array.isArray(p.identityTags) ? p.identityTags : [];
          this.setData({
            showMoreFields: true,
            basicOpen: true,
            basicExtraOpen: !!(p.customKinship || p.birthPlace || p.occupation),
            bioOpen: false,
            name: p.name,
            birthDate: p.birthDate || String(p.birthYear || ''),
            deathDate: p.deathDate || String(p.deathYear || ''),
            birthPlace: p.birthPlace || '',
            occupation: p.occupation || '',
            customKinship: p.customKinship || '',
            identityTags: tags,
            presetTags: PRESET_TAGS.map((label) => ({ label, selected: tags.includes(label) })),
            genderIndex: Math.max(0, genderValues.indexOf(p.gender)),
            deceased: !!p.deceased,
            bio: p.bio || '',
            storyCount: (state.events || []).filter((e) => e.status === 'confirmed').length
          });
          this.loadPrivateMemo();
        } catch (e) {
          this.setData({ blocked: true, error: e.message });
        }
      }
    },
    pickRelationTile(e) {
      const idx = Number(e.currentTarget.dataset.index);
      const label = options[idx];
      haptics.tap();
      const next = { relationIndex: idx, createStep: 2, error: '' };
      if (['父亲', '儿子'].includes(label)) next.genderIndex = 1;
      else if (['母亲', '女儿'].includes(label)) next.genderIndex = 2;
      else next.genderIndex = 0;
      this.setData(next);
    },
    backToRelationStep() {
      haptics.tap();
      this.setData({ createStep: 1, error: '' });
    },
    toggleKindChoice() {
      this.setData({ showKindChoice: !this.data.showKindChoice });
    },
    pickKindChip(e) {
      haptics.tap();
      this.setData({ kindIndex: Number(e.currentTarget.dataset.index) });
    },
    pickGenderChip(e) {
      haptics.tap();
      this.setData({ genderIndex: Number(e.currentTarget.dataset.index) });
    },
    pickMemoCategoryChip(e) {
      haptics.tap();
      this.setData({ memoCategoryIndex: Number(e.currentTarget.dataset.index) });
    },
    toggleMoreFields() {
      this.setData({ showMoreFields: !this.data.showMoreFields });
    },
    toggleBasicCard() {
      this.setData({ basicOpen: !this.data.basicOpen });
    },
    toggleBasicExtra() {
      this.setData({ basicExtraOpen: !this.data.basicExtraOpen });
    },
    toggleBioCard() {
      this.setData({ bioOpen: !this.data.bioOpen });
    },
    input(e) {
      this.setData({ [e.currentTarget.dataset.field]: e.detail.value });
    },
    choose(e) {
      const field = e.currentTarget.dataset.field,
        value = Number(e.detail.value);
      const next = { [field]: value };
      if (field === 'relationIndex') {
        const label = options[value];
        if (['父亲', '儿子'].includes(label)) next.genderIndex = 1;
        if (['母亲', '女儿'].includes(label)) next.genderIndex = 2;
      }
      this.setData(next);
    },
    toggleTag(e) {
      const tag = e.currentTarget.dataset.tag;
      const current = (this.data.identityTags || []).slice();
      const idx = current.indexOf(tag);
      if (idx >= 0) current.splice(idx, 1);
      else {
        if (current.length >= 12) {
          this.setData({ error: '最多选择 12 个身份标签' });
          return;
        }
        current.push(tag);
      }
      this.setData({
        identityTags: current,
        presetTags: PRESET_TAGS.map((label) => ({ label, selected: current.includes(label) })),
        error: ''
      });
    },
    addCustomTag() {
      const tag = String(this.data.customTag || '').trim();
      if (!tag) return;
      if (tag.length > 20) {
        this.setData({ error: '单个身份标签不超过 20 字' });
        return;
      }
      const current = (this.data.identityTags || []).slice();
      if (!current.includes(tag)) {
        if (current.length >= 12) {
          this.setData({ error: '最多选择 12 个身份标签' });
          return;
        }
        current.push(tag);
      }
      this.setData({
        identityTags: current,
        presetTags: PRESET_TAGS.map((label) => ({ label, selected: current.includes(label) })),
        customTag: '',
        error: ''
      });
    },
    async draftBio() {
      if (this.data.draftingBio || !this._personId) return;
      this.setData({ draftingBio: true, error: '' });
      try {
        const result = await api.draftBio({ personId: this._personId });
        if (result && result.bio) {
          this.setData({ bio: result.bio });
          wx.showToast({ title: '已草拟生平初稿', icon: 'success' });
        }
      } catch (e) {
        this.setData({ error: e.message });
      } finally {
        this.setData({ draftingBio: false });
      }
    },
    openTimeline() {
      openPage(this, { url: '/pages/museum/index' });
    },
    async loadPrivateMemo() {
      if (!this._personId) return;
      try {
        const res = await cloud.call('getPrivateMemo', { personId: this._personId });
        const candidates = [{ userId: '', name: '暂不指定其他管理人' }, ...(res.candidates || [])];
        const managerIdx = Math.max(0, candidates.findIndex((c) => c.userId === res.designatedManagerId));
        this.setData({
          memoVisible: true,
          memoCanEdit: !!res.canEdit,
          memoItems: res.items || [],
          memoCandidates: candidates,
          memoManagerIndex: managerIdx,
          memoError: ''
        });
      } catch (e) {
        this.setData({ memoVisible: false });
      }
    },
    toggleMemo() {
      this.setData({ memoOpen: !this.data.memoOpen });
    },
    addMemoItem() {
      const title = String(this.data.memoTitle || '').trim();
      const clue = String(this.data.memoClue || '').trim();
      if (!title || !clue) {
        this.setData({ memoError: '请填写线索标题和存放位置线索' });
        return;
      }
      const checkTitle = checkPrivateMemoSafe(title);
      if (!checkTitle.ok) {
        this.setData({ memoError: checkTitle.reason });
        return;
      }
      const checkClue = checkPrivateMemoSafe(clue);
      if (!checkClue.ok) {
        this.setData({ memoError: checkClue.reason });
        return;
      }
      const items = (this.data.memoItems || []).concat({
        id: uid('clue'),
        category: MEMO_CATEGORIES[this.data.memoCategoryIndex] || '其他线索',
        title,
        clue
      });
      this.setData({ memoItems: items, memoTitle: '', memoClue: '', memoError: '' });
    },
    removeMemoItem(e) {
      const id = e.currentTarget.dataset.id;
      this.setData({ memoItems: (this.data.memoItems || []).filter((item) => item.id !== id) });
    },
    async savePrivateMemo() {
      if (this.data.memoBusy || !this._personId) return;
      this.setData({ memoBusy: true, error: '', memoError: '' });
      try {
        const chosen = this.data.memoCandidates[this.data.memoManagerIndex];
        await cloud.call('savePrivateMemo', {
          personId: this._personId,
          items: this.data.memoItems || [],
          designatedManagerId: (chosen && chosen.userId) || ''
        });
        wx.showToast({ title: '已私密保存', icon: 'success' });
      } catch (e) {
        this.setData({ memoError: e.message });
      } finally {
        this.setData({ memoBusy: false });
      }
    },
    async toggleAuditLogs() {
      const next = !this.data.auditOpen;
      this.setData({ auditOpen: next });
      if (!next || !this._personId) return;
      try {
        const res = await cloud.call('auditLogs', { scope: 'archive', personId: this._personId, limit: 30 });
        const logs = (res.logs || []).map((row) => ({
          ...row,
          when: new Date(row.createdAt + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
        }));
        this.setData({ auditLogs: logs });
      } catch (e) {
        this.setData({ auditLogs: [] });
      }
    },
    async save() {
      if (this.data.busy || this.data.blocked) return;
      this.setData({ busy: true, error: '' });
      try {
        const d = this.data,
          person = {
            name: d.name,
            birthDate: d.birthDate,
            deathDate: d.deceased ? d.deathDate : '',
            gender: genderValues[d.genderIndex],
            deceased: d.deceased,
            birthPlace: d.birthPlace,
            occupation: d.occupation,
            customKinship: d.customKinship,
            identityTags: d.identityTags,
            bio: d.bio
          };
        if (this._creating) {
          const target = d.people[d.targetIndex],
            label = options[d.relationIndex];
          if (target && !this._placeholder && !label) throw new Error('请选择新家人与谁是什么关系');
          const relation = this._placeholder
            ? { placeholderId: this._placeholder }
            : target
              ? { target: target.id, label, kind: kindValues[d.kindIndex] }
              : undefined;
          this._requestId = this._requestId || uid('request');
          await account.createPerson(person, this._requestId, this._familyId, relation);
        } else {
          const repo = getRepository();
          repo.savePerson(person);
          await repo.sync();
          await account.refresh();
        }
        wx.reLaunch({ url: '/pages/relations/index?familyId=' + this._familyId });
      } catch (e) {
        this.setData({ error: e.message });
      } finally {
        this.setData({ busy: false });
      }
    }
  })
);
