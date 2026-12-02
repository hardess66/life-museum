const { modal } = require('../utils/page');
const { validateEvent } = require('../utils/events');
const api = require('./apiClient');

const organizeRequest =
  /^(?:请|麻烦)?(?:帮我|帮忙)?(?:把(?:刚才|这段|这些)(?:的)?(?:讲述|内容|回忆|故事)?|把它)?整理(?:一下|成故事|成一段故事|成故事卡片)?(?:吧|好吗)?[。！!？?]*$/;
const photoRequest =
  /(?:加|放|配|附|上传|添加)(?:上|一|几|些|张|个|我的|这|那|老)*(?:照片|图片|相片)[吧。！!]*$/;

function namedSegment(rows, instruction) {
  const ordinal = instruction.match(/第([一二三四五六七八九十\d]+)段/);
  if (ordinal) {
    const value = ordinal[1],
      n = Number(value) || segmentNumbers.indexOf(value) + 1;
    return rows[n - 1] || null;
  }
  if (rows.length === 1) return rows[0];
  const replaced = instruction.match(/(?:把|将)[「“]?(.+?)[」”]?(?:换成|改为|改成)/);
  if (replaced) {
    const original = replaced[1].trim();
    const matches = rows.filter(
      (c) => c.summary.includes(original) || c.title.includes(original) || c.time.raw.includes(original)
    );
    if (matches.length === 1) return matches[0];
  }
  const titles = rows.filter((c) => c.title && instruction.includes(c.title));
  if (titles.length === 1) return titles[0];
  const subject = instruction.match(
    /(?:给|把|在|关于)?[「“]?([^「“」，,。]{2,24}?)[」”]?(?:的)?(?:那|这|这一|那一)段/
  );
  if (subject) {
    const words = subject[1].replace(/^(?:请|帮我|请帮我)?(?:给|把|在|关于)/, '');
    const matches = rows.filter((c) => words && (c.title.includes(words) || c.summary.includes(words)));
    if (matches.length === 1) return matches[0];
  }
  return null;
}
const segmentNumbers = Array.from({ length: 30 }, (_, index) => {
  const digits = '一二三四五六七八九',
    n = index + 1;
  if (n < 10) return digits[n - 1];
  return (n >= 20 ? digits[Math.floor(n / 10) - 1] : '') + '十' + (n % 10 ? digits[(n % 10) - 1] : '');
});
const methods = {
  liveBatch() {
    const b = this._repo.read().batches.find((b) => this.data.preview && b.id === this.data.preview.id);
    if (!b || b.recordId !== this._id || b.confirmedAt) throw new Error('故事卡片已变化，请重新打开');
    return b;
  },
  cardBlocked() {
    return (
      this.data.extracting ||
      this.data.voiceBusy ||
      this.data.photoBusy ||
      this.data.cardBusy ||
      this.data.asking
    );
  },
  tapSegment(e) {
    if (!this.data.preview.confirmed) this.editSegment(e);
  },
  cancelSegmentChoice() {
    this.setData({ chooseFor: '' });
  },
  editSegment(e) {
    if (this.cardBlocked() || !this.finishSegment()) return;
    const row = this.data.preview.candidates.find((c) => c.id === e.currentTarget.dataset.id);
    this.setData({ editingSegment: row, error: '', chooseFor: '' });
    this._editBatchId = this.data.preview.id;
    this._followTail = false;
  },
  changeSegment(e) {
    this._segmentDirty = true;
    this.setData({ editingSegment: e.detail.value });
    clearTimeout(this._segmentTimer);
    this._segmentTimer = setTimeout(() => this.persistSegment(), 600);
  },
  persistSegment() {
    clearTimeout(this._segmentTimer);
    if (!this._segmentDirty) return true;
    try {
      const b = this.liveBatch(),
        value = this.data.editingSegment;
      if (this._editBatchId !== b.id || !b.candidates.some((c) => c.id === value.id))
        throw new Error('草稿已变化，请重新打开');
      const saved = this._repo.saveCandidates(
        b.id,
        b.candidates.map((c) => (c.id === value.id ? { ...c, ...value } : c))
      );
      this._segmentDirty = false;
      this.setData({ 'preview.candidates': saved.candidates, error: '' });
      return true;
    } catch (e) {
      this.setData({ error: e.message });
      return false;
    }
  },
  finishSegment() {
    if (!this.persistSegment()) return false;
    if (this.data.editingSegment) this.setData({ editingSegment: null });
    return true;
  },
  toggleSegment(e) {
    if (this.cardBlocked() || !this.finishSegment()) return;
    try {
      const b = this.liveBatch(),
        id = e.currentTarget.dataset.id;
      this._repo.saveCandidates(
        b.id,
        b.candidates.map((c) => (c.id === id ? { ...c, selected: !c.selected } : c))
      );
      this.reload();
    } catch (e) {
      this.setData({ error: e.message });
    }
  },
  sendCardCommand() {
    if (!this.flushDraft()) return false;
    try {
      this._repo.appendGuidedAnswer(
        this._id,
        this.data.draft.trim(),
        this._record.guidance.version,
        this._draftSources,
        null,
        null,
        { commandOnly: true }
      );
      this.setData({ voiceHint: '', chooseFor: '', error: '' });
      this.reload();
      return true;
    } catch (e) {
      this.setData({ error: e.message });
      return false;
    }
  },
  async targetSegment(action, id) {
    if (this.cardBlocked() || !this.finishSegment() || !this.flushDraft()) return;
    try {
      const b = this.liveBatch(),
        instruction = this.data.draft.trim();
      if (!b.candidates.length) {
        this.setData({ error: '请先添加一段故事' });
        return;
      }
      const photo = this._lastCardPhoto;
      const caption =
        action === 'edit' &&
        photo &&
        photo.batchId === b.id &&
        /^(?:这是|这张(?:照片|相片|图)(?:是|里|上))/.test(instruction);
      const targetId = id || (caption && photo.candidateId);
      const row = targetId
        ? b.candidates.find((c) => c.id === targetId)
        : namedSegment(b.candidates, instruction);
      if (!row) {
        this.setData({ chooseFor: action, error: '' });
        this.afterLayout(() => this.setData({ scrollTarget: 'card-targets' }));
        return;
      }
      this.setData({ chooseFor: '', error: '' });
      const target = { batchId: b.id, candidateId: row.id };
      if (action === 'photo' || action === 'photoCommand') {
        if (this.data.photoCount >= 4) throw new Error('每段回忆最多添加 4 张照片');
        wx.hideKeyboard();
        const added = await this.selectComponent('#photos-' + row.id).choose(target);
        if (added && added.length) {
          this._lastCardPhoto = added.length === 1 ? { ...target, assetId: added[0] } : null;
          if (action === 'photoCommand' && this.data.draft.trim() === instruction) this.sendCardCommand();
        }
        return;
      }
      if (!instruction) return;
      if (caption && row.id === photo.candidateId) {
        this._repo.appendGuidedAnswer(
          this._id,
          instruction,
          this._record.guidance.version,
          this._draftSources,
          null,
          null,
          { ...target, captionAssetId: photo.assetId }
        );
        this._lastCardPhoto = null;
        this.reload();
        this.setData({ notice: '已添加照片说明' });
        return;
      }
      const version = this._record.guidance.version,
        epoch = ++this._epoch;
      this.setData({ extracting: true, cardRevising: true, notice: '' });
      try {
        this._request = api.reviseCard({ ...target, recordId: this._id, instruction });
        const result = await this._request;
        if (!this._active || epoch !== this._epoch) return;
        if (this.data.draft.trim() !== instruction) throw new Error('输入内容已变化，请重新发送');
        if (!result.fields) {
          this.setData({ notice: result.clarification });
          return;
        }
        this._repo.appendGuidedAnswer(this._id, instruction, version, this._draftSources, null, null, {
          ...target,
          before: result.before,
          fields: result.fields
        });
        this._lastCardPhoto = null;
        this._draftDirty = false;
        this._draftSources = [];
        this.reload();
        this.setData({ notice: '已更新「' + result.fields.title + '」', scrollTarget: 'segment-' + row.id });
      } finally {
        if (epoch === this._epoch) {
          this._request = null;
          this.setData({ extracting: false, cardRevising: false });
        }
      }
    } catch (e) {
      if (this._active) this.setData({ error: e.message });
    }
  },
  pickSegment(e) {
    return this.targetSegment(this.data.chooseFor, e.currentTarget.dataset.id);
  },
  async confirmCard() {
    if (this.cardBlocked() || !this.finishSegment() || !this.flushDraft()) return;
    if (this.data.hasDraft) {
      this.setData({ error: '输入框里还有内容，请先发送或清空' });
      return;
    }
    this.setData({ cardBusy: true, chooseFor: '', error: '' });
    try {
      const b = this.liveBatch(),
        selected = b.candidates.filter((c) => c.selected);
      if (!selected.length) throw new Error('请至少选择一段故事');
      for (const c of selected) {
        try {
          validateEvent(c, b.inputTextSnapshot);
        } catch (error) {
          this._editBatchId = b.id;
          this.setData({ editingSegment: c, scrollTarget: 'segment-' + c.id });
          throw error;
        }
      }
      if (!this.data.canManageMemory && !this.data.canPublish) {
        await this._repo.sync();
        if (this._active) this.setData({ notice: '已提交给档案管理人' });
        return;
      }
      const old = this._repo
        .read()
        .events.filter((e) => e.recordId === b.recordId && e.status === 'confirmed' && e.batchId !== b.id);
      const replace = !this._record.targetEventId && !b.restore && old.length > 0;
      if (
        replace &&
        !(
          await modal({
            title: '更新这次讲述的故事？',
            content: '原来收入的 ' + old.length + ' 段故事将由本次选中的故事替换。',
            confirmText: '确认更新'
          })
        ).confirm
      )
        return;
      await this._repo.commit('confirmBatch', b.id, replace);
      if (this._active) {
        this.reload();
        this.setData({ notice: '' });
      }
    } catch (e) {
      if (this._active) this.setData({ error: e.message });
    } finally {
      this.setData({ cardBusy: false });
    }
  }
};
module.exports = { methods, organizeRequest, photoRequest, namedSegment };
