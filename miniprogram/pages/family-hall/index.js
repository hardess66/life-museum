const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
const cloud = require('../../services/cloudClient');
const { uid } = require('../../services/repository');
const { checkFamilyHallCredentialSafe } = require('../../services/sensitiveGuard');
const { modal } = require('../../utils/page');
const haptics = require('../../utils/haptics');

const CATEGORIES = ['故居老宅', '历年全家福', '家族大事照', '岁月老物件', '纪念凭证'];

function todayLabel() {
  const d = new Date(Date.now() + 8 * 3600000);
  return d.getUTCFullYear() + '年' + (d.getUTCMonth() + 1) + '月';
}

Page(readablePage({
  data: {
    familyName: '',
    isAdmin: false,
    spirit: { motto: '', ancestralHome: '', migrationHistory: '', mottoDrafts: [] },
    editingSpirit: false,
    showSpiritMore: false,
    motto: '',
    ancestralHome: '',
    migrationHistory: '',
    draftNotes: '',
    categories: ['全部', ...CATEGORIES],
    uploadCategories: CATEGORIES,
    activeCategory: '全部',
    items: [],
    filteredItems: [],
    showUpload: false,
    showUploadMore: false,
    uploadCatIndex: 0,
    itemTitle: '',
    itemDesc: '',
    itemYear: '',
    itemLocation: '',
    uploadPhotoPath: '',
    loading: true,
    busy: false,
    error: ''
  },
  onLoad(q) {
    this._familyId = (q && q.familyId) || '';
  },
  onShow() {
    this.reload();
  },
  async reload() {
    const session = account.snapshot();
    if (!session) { wx.reLaunch({ url: '/pages/login/index' }); return; }
    this._familyId = this._familyId || session.familyId;
    this.setData({ loading: true, error: '' });
    try {
      const res = await cloud.call('getFamilyHall', { familyId: this._familyId });
      const spirit = res.spirit || { motto: '', ancestralHome: '', migrationHistory: '', mottoDrafts: [] };
      this.setData({
        familyName: res.familyName || '家庭馆',
        isAdmin: !!res.isAdmin,
        spirit,
        motto: spirit.motto || '',
        ancestralHome: spirit.ancestralHome || '',
        migrationHistory: spirit.migrationHistory || '',
        items: res.items || [],
        loading: false
      });
      this.applyFilter();
    } catch (e) {
      this.setData({ loading: false, error: e.message });
    }
  },
  applyFilter() {
    const cat = this.data.activeCategory;
    const filteredItems = cat === '全部' ? this.data.items : this.data.items.filter(i => i.category === cat);
    this.setData({ filteredItems });
  },
  pickCategory(e) {
    haptics.tap();
    this.setData({ activeCategory: e.currentTarget.dataset.cat });
    this.applyFilter();
  },
  input(e) {
    this.setData({ [e.currentTarget.dataset.field]: e.detail.value });
  },
  pickUploadCategoryChip(e) {
    haptics.tap();
    this.setData({ uploadCatIndex: Number(e.currentTarget.dataset.index) });
  },
  toggleSpiritEdit() {
    this.setData({ editingSpirit: !this.data.editingSpirit, showSpiritMore: false, error: '' });
  },
  toggleSpiritMore() {
    this.setData({ showSpiritMore: !this.data.showSpiritMore });
  },
  toggleUploadMore() {
    this.setData({ showUploadMore: !this.data.showUploadMore });
  },
  cancelUpload() {
    this.setData({ showUpload: false, showUploadMore: false, uploadPhotoPath: '', error: '' });
  },
  // Action-first: tap upload -> immediately open photo picker, then show minimal preview composer
  async startPhotoUpload() {
    haptics.tap();
    const defaultIdx = Math.max(0, CATEGORIES.indexOf(this.data.activeCategory));
    this.setData({ uploadCatIndex: defaultIdx, error: '' });
    const picked = await this.choosePhoto();
    this.setData({ showUpload: true, showUploadMore: false });
    if (!picked && !this.data.uploadPhotoPath) {
      // User cancelled native picker; keep compact dropzone open so they can also add text or retry
    }
  },
  async aiDraftMotto() {
    if (this.data.busy) return;
    const notes = String(this.data.draftNotes || '').trim();
    if (!notes) { this.setData({ error: '请先输入或粘贴一段家族讨论内容' }); return; }
    this.setData({ busy: true, error: '' });
    try {
      const res = await cloud.call('draftFamilyMotto', { familyId: this._familyId, notes });
      this.setData({
        motto: res.motto || this.data.motto,
        ancestralHome: res.ancestralHome || this.data.ancestralHome,
        migrationHistory: res.migrationHistory || this.data.migrationHistory
      });
      wx.showToast({ title: '已提炼家风草稿', icon: 'success' });
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this.setData({ busy: false });
    }
  },
  adoptDraft(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const d = (this.data.spirit.mottoDrafts || [])[idx];
    if (!d) return;
    this.setData({
      editingSpirit: true,
      motto: d.motto || this.data.motto,
      ancestralHome: d.ancestralHome || this.data.ancestralHome,
      migrationHistory: d.migrationHistory || this.data.migrationHistory
    });
  },
  async saveSpirit() {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      await cloud.call('saveFamilySpirit', {
        familyId: this._familyId,
        motto: this.data.motto,
        ancestralHome: this.data.ancestralHome,
        migrationHistory: this.data.migrationHistory,
        suggestOnly: !this.data.isAdmin
      });
      this.setData({ editingSpirit: false, showSpiritMore: false, draftNotes: '' });
      await this.reload();
      wx.showToast({ title: this.data.isAdmin ? '家风家训已定稿' : '已提交给管理员定稿', icon: 'success' });
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this.setData({ busy: false });
    }
  },
  async choosePhoto() {
    try {
      const res = await new Promise((resolve, reject) =>
        wx.chooseMedia({ count: 1, mediaType: ['image'], sourceType: ['album', 'camera'], sizeType: ['compressed'], success: resolve, fail: reject })
      );
      const file = res.tempFiles && res.tempFiles[0];
      if (file) {
        this.setData({ uploadPhotoPath: file.tempFilePath, error: '' });
        return true;
      }
    } catch (ignored) {}
    return false;
  },
  async submitItem() {
    if (this.data.busy) return;
    const category = CATEGORIES[this.data.uploadCatIndex] || CATEGORIES[0];
    const rawTitle = String(this.data.itemTitle || '').trim();
    const description = String(this.data.itemDesc || '').trim();
    if (!this.data.uploadPhotoPath && !rawTitle && !description) {
      this.setData({ error: '请先选一张照片，或写一句来历' });
      return;
    }
    // Zero-required-typing: auto-generate friendly title when photo is uploaded without text
    const title = rawTitle || (description ? description.slice(0, 18) : category + ' · ' + todayLabel());
    const check = checkFamilyHallCredentialSafe(title + ' ' + description);
    if (!check.ok) { this.setData({ error: check.reason }); return; }
    this.setData({ busy: true, error: '' });
    try {
      let photoAssetId = '';
      if (this.data.uploadPhotoPath) {
        const session = account.snapshot();
        const fam = session && session.families.find(f => f.id === this._familyId);
        const targetPerson = fam && (fam.people.find(p => p.isSelf && p.permission !== 'none') || fam.people.find(p => p.permission !== 'none'));
        const personId = (targetPerson && targetPerson.id) || account.active().personId;
        const asset = await cloud.call('reserveAsset', {
          personId,
          uploadId: uid('hall'),
          kind: 'photo',
          forFamilyHall: true
        });
        const ticket = await cloud.call('assetUploadTicket', { assetId: asset.id, forFamilyHall: true });
        const uploaded = await require('../../services/cloudUpload').upload(ticket, this.data.uploadPhotoPath);
        const ready = await cloud.call('finalizeAsset', { assetId: asset.id, fileID: uploaded.fileID, forFamilyHall: true });
        photoAssetId = ready.id;
      }
      await cloud.call('addFamilyHallItem', {
        familyId: this._familyId,
        requestId: uid('hi'),
        category,
        title,
        description,
        year: this.data.itemYear ? Number(this.data.itemYear) : null,
        location: this.data.itemLocation,
        photoAssetId
      });
      this.setData({
        showUpload: false,
        showUploadMore: false,
        itemTitle: '',
        itemDesc: '',
        itemYear: '',
        itemLocation: '',
        uploadPhotoPath: ''
      });
      await this.reload();
      wx.showToast({ title: '已收入家庭馆', icon: 'success' });
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this.setData({ busy: false });
    }
  },
  previewImage(e) {
    const url = e.currentTarget.dataset.url;
    if (url) wx.previewImage({ current: url, urls: [url] });
  },
  async deleteItem(e) {
    const itemId = e.currentTarget.dataset.id;
    const ok = await modal({ title: '从家庭馆移除这条记录？', confirmColor: '#b04a44' });
    if (!ok.confirm) return;
    try {
      await cloud.call('deleteFamilyHallItem', { familyId: this._familyId, itemId });
      await this.reload();
    } catch (err) {
      this.setData({ error: err.message });
    }
  }
}));
