const cloud = require('../../services/cloudClient');
const { uid } = require('../../services/repository');
const { getRecorderService } = require('../../services/audio');
const { recordPermissionError } = require('../../services/recordPermission');
const { modal } = require('../../utils/page');
const haptics = require('../../utils/haptics');
Component({
  options: { addGlobalClass: true },
  properties: { personId: String, eventId: String },
  data: {
    rows: [],
    text: '',
    error: '',
    busy: false,
    recording: false,
    clip: '',
    seconds: 0,
    replyId: '',
    replyName: ''
  },
  observers: {
    'personId,eventId'() {
      if (this._live) this.reset();
    }
  },
  lifetimes: {
    attached() {
      this._visible = true;
      this._live = true;
      this.reset();
    },
    detached() {
      this._live = false;
      this.stopMedia();
    }
  },
  pageLifetimes: {
    show() {
      this._visible = true;
      this.reload();
    },
    hide() {
      this._visible = false;
      this.stopMedia();
    }
  },
  methods: {
    reset() {
      this._epoch = (this._epoch || 0) + 1;
      this.stopMedia();
      this._requestId = '';
      this.setData({
        rows: [], liked: false, likeLabel: '',
        text: '',
        clip: '',
        replyId: '',
        replyName: '',
        busy: false,
        error: '',
        seconds: 0
      });
      this.reload();
    },
    scope() {
      return { personId: this.properties.personId, eventId: this.properties.eventId || '' };
    },
    async reload() {
      const epoch = this._epoch,
        scope = this.scope();
      if (!scope.personId) return;
      try {
        const result = await cloud.call('commentList', scope);
        if (!this._live || epoch !== this._epoch) return;
        const rows = result.comments,
          parents = new Set(rows.map((r) => r.id));
        const ordered = [];
        for (const r of rows.filter((r) => !r.parentId || !parents.has(r.parentId))) {
          ordered.push(r);
          if (!r.parentId) ordered.push(...rows.filter((reply) => reply.parentId === r.id));
        }
        this.setData({ rows: ordered, liked: result.liked, likeLabel: (result.likeNames || []).join('、'), templateId: result.templateId, error: '' });
      } catch (e) {
        if (this._live && epoch === this._epoch) this.setData({ error: e.message });
      }
    },
    async likeStory() {
      if (this._likingStory) return;
      this._likingStory = true;
      const epoch = this._epoch;
      const prevLiked = !!this.data.liked;
      const prevLabel = this.data.likeLabel || '';
      const nextLiked = !prevLiked;
      haptics.tap();
      this.setData({ liked: nextLiked, justLiked: nextLiked });
      try {
        const result = await cloud.call('likeStory', { ...this.scope(), liked: nextLiked });
        if (epoch === this._epoch && this._live) {
          this.setData({
            liked: result.liked,
            likeLabel: (result.likeNames || []).join('、'),
            justLiked: false
          });
          this.triggerEvent('changed');
        }
      } catch (e) {
        if (epoch === this._epoch && this._live) {
          this.setData({ liked: prevLiked, likeLabel: prevLabel, justLiked: false, error: e.message });
        }
      } finally {
        this._likingStory = false;
      }
    },
    input(e) {
      this._requestId = '';
      this.setData({ text: e.detail.value });
    },
    reply(e) {
      this._requestId = '';
      this.setData({ replyId: e.currentTarget.dataset.id, replyName: e.currentTarget.dataset.name });
    },
    cancelReply() {
      this._requestId = '';
      this.setData({ replyId: '', replyName: '' });
    },
    clearClip() {
      this._requestId = '';
      this.setData({ clip: '', seconds: 0 });
    },
    stopMedia() {
      if (this._unsub) this._unsub();
      this._unsub = null;
      if (this._voiceId) {
        const service = getRecorderService();
        service.cancel(this._voiceId);
        service.forget(this._voiceId);
        this._voiceId = null;
      }
      if (this._player) {
        this._player.destroy();
        this._player = null;
      }
      if (this._live) this.setData({ recording: false });
    },
    async record() {
      if (this.data.busy) return;
      const service = getRecorderService();
      if (this.data.recording) {
        service.stop(this._voiceId);
        return;
      }
      const epoch = this._epoch;
      this.setData({ busy: true, error: '' });
      try {
        const setting = await new Promise((resolve, reject) =>
          wx.getPrivacySetting({ success: resolve, fail: reject })
        );
        if (setting.needAuthorization) {
          this.setData({ needsPrivacy: true });
          return;
        }
        await new Promise((resolve, reject) =>
          wx.authorize({
            scope: 'scope.record',
            success: resolve,
            fail: (e) => reject(recordPermissionError(e))
          })
        );
        if (!this._live || !this._visible || epoch !== this._epoch) return;
        this.stopMedia();
        this._requestId = '';
        this._voiceId = uid('voiceComment');
        this._unsub = service.subscribe(this._voiceId, (s) => {
          if (!this._live) return;
          this.setData({
            recording: !!(s.starting || s.recording),
            seconds: s.seconds || 0,
            error: s.audioError || '',
            ...(s.tempFilePath
              ? { clip: s.tempFilePath, seconds: Math.min(60, Math.ceil(s.duration / 1000)) }
              : {})
          });
        });
        service.start(this._voiceId, { transient: true });
      } catch (e) {
        if (this._live) this.setData({ error: e.message || '录音失败，请重试' });
      } finally {
        if (this._live && epoch === this._epoch) this.setData({ busy: false });
      }
    },
    consent(e) {
      if (!/fail|cancel|deny/i.test(e.detail.errMsg || '')) {
        this.setData({ needsPrivacy: false });
        this.record();
      }
    },
    subscribe() {
      const templateId = this.data.templateId;
      wx.requestSubscribeMessage({
        tmplIds: [templateId],
        success: async (result) => {
          if (result[templateId] !== 'accept') return;
          try {
            await cloud.call('subscribeComment', { templateId, subscription: 'accept' });
            wx.showToast({ title: '已订阅下次留言' });
          } catch (e) {
            if (this._live) this.setData({ error: e.message });
          }
        },
        fail: () => {
          if (this._live) this.setData({ error: '订阅未完成，请重试' });
        }
      });
    },
    async send() {
      if (this.data.busy || this.data.recording) return;
      haptics.tap();
      const scope = this.scope(),
        epoch = this._epoch,
        { text, clip, replyId } = this.data;
      this.setData({ busy: true, error: '' });
      try {
        const audio = clip ? wx.getFileSystemManager().readFileSync(clip, 'base64') : '';
        this._requestId = this._requestId || uid('comment');
        await cloud.call('addComment', {
          ...scope,
          requestId: this._requestId,
          parentId: replyId,
          text: clip ? '' : text,
          audio
        });
        if (!this._live || this._epoch !== epoch) return;
        this._requestId = '';
        this.setData({ text: '', clip: '', seconds: 0, replyId: '', replyName: '' });
        await this.reload();
        this.triggerEvent('changed');
      } catch (e) {
        if (this._live && this._epoch === epoch) this.setData({ error: e.message });
      } finally {
        if (this._live && this._epoch === epoch) this.setData({ busy: false });
      }
    },
    async action(e) {
      if (this.data.busy) return;
      const { id, action, liked } = e.currentTarget.dataset,
        epoch = this._epoch;
      const scope = this.scope();
      if (action === 'likeComment') {
        const idx = this.data.rows.findIndex(r => r.id === id);
        const prev = idx >= 0 ? { ...this.data.rows[idx] } : null;
        const nextLiked = !liked;
        haptics.tap();
        if (idx >= 0) {
          this.setData({
            ['rows[' + idx + '].liked']: nextLiked,
            ['rows[' + idx + '].likeCount']: Math.max(0, (prev.likeCount || 0) + (nextLiked ? 1 : -1))
          });
        }
        try {
          await cloud.call(action, { ...scope, commentId: id, liked: nextLiked });
          if (this._live && epoch === this._epoch) this.triggerEvent('changed');
        } catch (err) {
          if (this._live && epoch === this._epoch) {
            if (idx >= 0 && prev) this.setData({ ['rows[' + idx + ']']: prev });
            this.setData({ error: err.message });
          }
        }
        return;
      }
      this.setData({ busy: true });
      try {
        if (
          action === 'deleteComment' &&
          !(
            await modal({
              title: '删除这条评论？',
              content: '家人将无法再查看这条评论。',
              confirmText: '删除'
            })
          ).confirm
        )
          return;
        if (!this._live || this._epoch !== epoch) return;
        const result = await cloud.call(action, { ...scope, commentId: id, liked: !liked });
        if (!this._live || epoch !== this._epoch) return;
        if (action === 'commentAudio') {
          if (this._player) this._player.destroy();
          this._player = wx.createInnerAudioContext();
          this._player.src = result.url;
          this._player.onError(() => {
            if (this._live) this.setData({ error: '播放失败，请重试' });
          });
          this._player.play();
        } else {
          await this.reload();
          this.triggerEvent('changed');
        }
      } catch (err) {
        if (this._live && this._epoch === epoch) this.setData({ error: err.message });
      } finally {
        if (this._live && this._epoch === epoch) this.setData({ busy: false });
      }
    }
  }
});
