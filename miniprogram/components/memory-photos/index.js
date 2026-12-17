const account = require('../../services/account');
const cloud = require('../../services/cloudClient');
const { uid } = require('../../services/repository');
Component({
  properties: { layout: { type: String, value: 'compact' }, personId: { type: String, value: '' }, eventId: { type: String, value: '' }, removable: { type: Boolean, value: false }, recordIds: { type: Array, value: [] }, editableId: { type: String, value: '' }, assetIds: { type: Array, value: null }, filtered: { type: Boolean, value: false } },
  data: { photos: [], busy: false, error: '', progress: '' },
  observers: { 'recordIds, assetIds, filtered'() { if (this._attached) this.refresh(); } },
  lifetimes: {
    attached() { this._attached = true; this._urls = new Map(); this.refresh(); this._unsubscribe = account.subscribe(() => this.refresh()); },
    detached() { this._attached = false; if (this._unsubscribe) this._unsubscribe(); }
  },
  pageLifetimes: { show() { this.refresh(); } },
  methods: {
    repository() { return this.properties.personId ? account.forContext(account.personContext(this.properties.personId)) : account.getRepository(); },
    canChangeStory() { return account.canManageStory(this.properties.personId ? account.personContext(this.properties.personId) : account.active()); },
    async refresh() {
      if (!this._attached) return;
      const epoch = (this._epoch || 0) + 1; this._epoch = epoch;
      try {
        const repo = this.repository(), state = repo.read();
        const photos = state.records.filter(r => this.properties.recordIds.includes(r.id)).flatMap(r => r.photos || []);
        const unique = [...new Map(photos.map(p => [p.assetId, p])).values()];
        const visible = this.properties.filtered ? unique.filter(p => (this.properties.assetIds || []).includes(p.assetId)) : unique;
        const rows = await Promise.all(visible.map(async photo => {
          const cached = this._urls.get(photo.assetId);
          if (cached && cached.until > Date.now()) return { ...photo, url: cached.url, loaded: true };
          try { const result = await cloud.call('assetURL', { assetId: photo.assetId }); this._urls.set(photo.assetId, { url: result.url, until: Date.now() + 480000 }); return { ...photo, url: result.url, loaded: false }; }
          catch (e) { return { ...photo, url: '', loaded: false }; }
        }));
        if (this._attached && epoch === this._epoch && repo === this.repository()) this.setData({ photos: rows });
      } catch (e) { if (this._attached && epoch === this._epoch) this.setData({ photos: [] }); }
    },
    async choose(target) {
      if (this.data.busy || !this.properties.editableId || !(this.properties.eventId ? this.canChangeStory() : account.canEditRecord(this.properties.editableId))) return;
      const repo = this.repository(), recordId = this.properties.editableId;
      const record = repo.read().records.find(r => r.id === recordId);
      const eventId = this.properties.eventId;
      const count = 4 - (eventId ? (this.properties.assetIds || []).length : (record.photos || []).length); if (count <= 0) return;
      this.setData({ busy: true, error: '', progress: '' }); this.triggerEvent('busy', { busy: true });
      try {
        const result = await new Promise((resolve, reject) => wx.chooseMedia({ count, mediaType: ['image'], sourceType: ['album', 'camera'], sizeType: ['compressed'], success: resolve, fail: reject }));
        if (!this._attached) return;
        const files = result.tempFiles || [];
        if (files.length > count) throw new Error('每篇故事最多添加 4 张照片');
        if (files.some(file => file.size > 10 * 1024 * 1024)) throw new Error('每张照片不能超过 10MB');
        if (!files.length) return;
        const consent = await new Promise(resolve => wx.showModal({ title: '添加照片', content: '所选照片将上传到这份回忆，获授权的家人可查看。', confirmText: '添加', success: resolve, fail: () => resolve({ confirm: false }) }));
        if (!consent.confirm || !this._attached) return;
        await repo.sync();
        const added = [];
        for (let i = 0; i < files.length; i++) {
          if (!this._attached) return;
          this.setData({ progress: '正在添加照片 ' + (i + 1) + '/' + files.length });
          const asset = await cloud.call('reserveAsset', { personId: repo.read().person.id, uploadId: uid('photo'), kind: 'photo' });
          const ticket = await cloud.call('assetUploadTicket', { assetId: asset.id });
          const uploaded = await require('../../services/cloudUpload').upload(ticket, files[i].tempFilePath);
          const ready = await cloud.call('finalizeAsset', { assetId: asset.id, fileID: uploaded.fileID });
          repo.attachPhoto(recordId, { assetId: ready.id, fileID: ready.fileID }, eventId ? { eventId } : target || null);
          await repo.sync();
          added.push(ready.id);
          this.triggerEvent('change'); await this.refresh();
        }
        return added;
      } catch (e) {
        const raw = (e && e.errMsg) || '';
        if (this._attached && !/cancel/i.test(raw)) {
          const msg = /privacy/i.test(raw)
            ? '请先同意隐私保护指引后再上传图片'
            : /auth deny|authorize/i.test(raw)
              ? '请先允许访问相册或相机后再上传图片'
              : (e && e.message) || '图片未上传完成，请重试；已上传的图片会保留';
          this.setData({ error: msg });
        }
      } finally {
        if (this._attached) { this.setData({ busy: false, progress: '' }); this.triggerEvent('busy', { busy: false }); this.triggerEvent('change'); }
      }
    },
    async remove(e) {
      if (!this.properties.removable || !this.properties.eventId) return;
      const eventId = this.properties.eventId, assetId = e.currentTarget.dataset.id;
      const repo = this.repository();
      const result = await new Promise(resolve => wx.showModal({ title: '从故事中移除照片？', confirmText: '移除', success: resolve, fail: () => resolve({}) }));
      if (!result.confirm || !this._attached || repo !== this.repository()) return;
      try { repo.removeStoryPhoto(eventId, assetId); this.triggerEvent('change'); }
      catch (err) { this.setData({ error: err.message }); }
    },
    preview(e) { const url = e.currentTarget.dataset.url; if (url) wx.previewImage({ current: url, urls: this.data.photos.map(p => p.url).filter(Boolean) }); else this.refresh(); },
    imageLoaded(e) { const index = this.data.photos.findIndex(p => p.assetId === e.currentTarget.dataset.id); if (index >= 0 && !this.data.photos[index].loaded) this.setData({ ['photos[' + index + '].loaded']: true }); },
    imageFailed(e) { this._urls.delete(e.currentTarget.dataset.id); const index = this.data.photos.findIndex(p => p.assetId === e.currentTarget.dataset.id); if (index >= 0) this.setData({ ['photos[' + index + '].url']: '', ['photos[' + index + '].loaded']: false }); }
  }
});
