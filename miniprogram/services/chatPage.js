const { openPage } = require('../utils/navigation');
const { readablePage, read: readPreferences } = require('./reading');
const { getRepository } = require('./repository');
const { editorDefinition } = require('./storyEditor');
const { guard } = require('../utils/page');
const { nextInterview, isPauseRequest, isFinishRequest, hasTimeCue, voiceSources } = require('./guidance');
const { modal } = require('../utils/page');
const { uid } = require('./repository');
const inlineVoice = require('./guidedVoice');
const api = require('./apiClient');
const { updateView } = require('../utils/view');
const { createChatViewport, inputMetrics } = require('./chatViewport');
const card = require('./chatStoryCard');
const { unassignedPhotoIds, storyPhotoIds } = require('./storyLinks');
const { recommendations, shuffled } = require('./promptCorpus');
const haptics = require('../utils/haptics');
function findEmptyRecord(state, account) {
  return state.records.find(
    (r) =>
      r.guidance &&
      !r.guidance.theme &&
      !r.targetEventId &&
      !r.correction &&
      !r.currentText.trim() &&
      !r.guidance.draft.trim() &&
      !(r.photos || []).length &&
      !state.records.some((v) => v.guidanceParent && v.guidanceParent.recordId === r.id) &&
      account.canEditRecord(r.id)
  );
}
module.exports = function chatPage() {
  const base = editorDefinition('text');
  return readablePage(
    Object.assign({}, base, inlineVoice.methods, card.methods, {
      data: Object.assign({}, base.data, inlineVoice.data, {
        sidebarOpen: false,
        switcherOpen: false,
        switchingPerson: false,
        isSelfPerson: true,
        switchablePeople: [],
        history: [],
        activeHistory: [],
        archivedHistory: [],
        showArchivedHistory: false,
        canCleanDrafts: false,
        attachTrayOpen: false,
        attachBusy: false,
        attachments: [],
        earlyStopPrompt: false,
        syncToFamilyChecked: false,
        recommendations: [],
        emptyChat: true,
        syncError: '',
        unreadCount: 0,
        photoBusy: false,
        canChat: true,
        navTop: 0,
        draft: '',
        hasDraft: false,
        messages: [],
        smart: false,
        asking: false,
        notice: '',
        preview: null,
        editingSegment: null,
        chooseFor: '',
        cardBusy: false,
        scrollTarget: '',
        answerCount: 0,
        keyboardInset: 0,
        safeBottom: 0,
        inputHeight: 27,
        inputLineHeight: 27,
        keyboardOpen: false,
        showJump: false
      }),
      onLoad(query) {
        this._active = true;
        this._epoch = 0;
        this._query = query || {};
        this._requestedVoiceId = this._query.source || null;
        this._followTail = true;
        this.initialize();
        const info = wx.getWindowInfo();
        const capsule = wx.getMenuButtonBoundingClientRect();
        this.setData({ navTop: capsule.bottom + 10 || info.statusBarHeight + 48 });
      },
      initialize() {
        try {
          const state = guard();
          if (!state) return;
          this._repo = getRepository();
          const account = require('./account');
          this._personId = state.person.id;
          this.setData({ person: state.person, canChat: account.active().permission !== 'view' });
          this.refreshSwitchablePeople();
          if (!this.data.canChat) {
            this.loadHistory();
            return;
          }
          const empty = !this._query.topic && findEmptyRecord(state, account);
          const record = this._query.id
            ? state.records.find((r) => r.id === this._query.id)
            : empty || this._repo.createGuidedRecord(this._query.topic);
          if (!record || !record.guidance) throw new Error('引导记录不存在，请返回首页重新打开');
          if (!this.canOpenChat(record)) {
            openPage(this, { replace: true, url: '/pages/record-detail/index?id=' + record.id });
            return;
          }
          if (record.correction) {
            openPage(this, { replace: true, url: '/pages/revise/index?id=' + record.id });
            return;
          }
          this._id = record.id;
          this._personId = state.person.id;
          this._draftDirty = false;
          const draft = record.guidance.draft;
          this._followTail = !!(record.currentText.trim() || draft.trim());
          this._draftSources = record.guidance.draftSourceRecordIds || [];
          this.setData({
            person: state.person,
            canPublish: account.canManageStory(),
            draft,
            hasDraft: !!draft.trim(),
            voiceMode: this._query.input !== 'text' && !draft.trim(),
            voiceDraftCount: this._draftSources.length,
            error: ''
          });
          this._pool = shuffled();
          this.syncSmartPreference();
          this.reload();
        } catch (e) {
          this.setData({ error: e.message });
        }
      },
      canOpenChat(record) {
        if (!record) return false;
        const account = require('./account');
        return account.canEditRecord(record.id) || (!!record.guidance && ['photo_prompt', 'completed'].includes(record.guidance.stage) && account.canManageStory());
      },
      loadRecommendations() {
        if (!this._repo || !this.data.emptyChat || !this.data.canChat) return;
        const account = require('./account'), session = account.snapshot();
        const family = session && session.families.find(f => f.id === session.familyId);
        const state = this._repo.read();
        this.setData({ recommendations: recommendations({
          records: state.records.filter(r => r.id !== this._id && account.canEditRecord(r.id) && !state.batches.some(b => b.recordId === r.id && b.confirmedAt)),
          person: state.person, people: family ? family.people : [state.person], anniversaries: family ? family.anniversaries : [],
          comments: this._comments || [], personId: state.person.id, pool: this._pool
        }) });
      },
      switchRecord(nextId, animateFirst = false) {
        this._epoch++;
        if (this._followup) this._followup.abort();
        if (this._request) this._request.abort();
        this._followup = null;
        this._request = null;
        clearTimeout(this._draftTimer);
        this._id = nextId;
        this._query = nextId ? { id: nextId } : {};
        this._draftDirty = false;
        this._seenMessageIds = animateFirst ? new Set() : null;
        this._followTail = !animateFirst;
        this.setData({
          sidebarOpen: false,
          attachTrayOpen: false,
          earlyStopPrompt: false,
          syncToFamilyChecked: false,
          celebrate: false,
          editingSegment: null,
          chooseFor: '',
          supplementing: false,
          asking: false,
          extracting: false,
          cardRevising: false,
          notice: '',
          error: ''
        });
        this.syncSmartPreference();
        this.reload();
        this.loadRecommendations();
        if (this.data.commentCard) this.markComment(this.data.commentCard);
        this.afterLayout(() => {
          this.inputLinesChanged();
          if (this.data.messages.length) this.scrollLatest();
        });
      },
      chooseRecommendation(e) {
        if (this._navigationToken || this.cardBlocked() || this.data.hasDraft || !this.flushDraft()) return;
        const row = this.data.recommendations[e.currentTarget.dataset.index];
        if (!row || !this.data.emptyChat) return;
        try {
          haptics.tap();
          const id = row.kind === 'resume' ? row.id : this._repo.createGuidedRecord(null, null, row).id;
          this.switchRecord(id, row.kind !== 'resume');
        } catch (err) { this.setData({ error: err.message }); }
      },
      async playComment() {
        const c = this.data.commentCard;
        try {
          const { url } = await require('./cloudClient').call('commentAudio', { personId: this._personId, eventId: c.eventId, commentId: c.id });
          if (!this._active) return;
          if (this._commentPlayer) this._commentPlayer.destroy();
          this._commentPlayer = wx.createInnerAudioContext();
          this._commentPlayer.src = url;
          this._commentPlayer.play();
        } catch (e) { this.setData({ error: e.message }); }
      },
      async markComment(row) {
        try {
          await require('./cloudClient').call('readNotifications', { items: [{ id: row.id, kind: 'comment', dueAt: row.dueAt }] });
        } catch (e) { if (this._active) this.setData({ notice: '评论已打开，已读状态待同步' }); }
      },
      loadHistory() {
        try {
          const state = this._repo.read();
          const account = require('./account');
          const all = state.records
            .filter(
              (r) =>
                r.guidance &&
                !r.correction &&
                (r.currentText.trim() || r.guidance.draft.trim() || (r.photos || []).length || (r.attachments || []).length)
            )
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .map((r) => {
              const organized = r.status === 'organized';
              const pending = r.status === 'pending';
              return {
                id: r.id,
                title:
                  r.currentText.trim().slice(0, 22) ||
                  r.guidance.draft.trim().slice(0, 22) ||
                  ((r.photos || []).length ? '照片回忆' : '附件回忆'),
                active: r.id === this._id,
                organized,
                statusLabel: organized ? '已入馆' : pending ? '待核对' : '未讲完',
                canDelete: !organized && account.canDeleteRecord(r.id)
              };
            });
          const activeHistory = all.filter((item) => !item.organized);
          const archivedHistory = all.filter((item) => item.organized);
          updateView(this, {
            history: all,
            activeHistory,
            archivedHistory,
            canCleanDrafts: activeHistory.some((item) => item.canDelete && !item.active),
            person: state.person
          });
        } catch (e) {
          this.setData({ error: e.message });
        }
      },
      toggleArchivedHistory() {
        haptics.tap();
        this.setData({ showArchivedHistory: !this.data.showArchivedHistory });
      },
      async cleanDrafts() {
        const targets = (this.data.activeHistory || []).filter((item) => item.canDelete && item.id !== this._id);
        if (!targets.length) return;
        const ok = await modal({
          title: '清理未入馆废稿？',
          content: '将删除 ' + targets.length + ' 条其他未入馆草稿，已入馆故事不受影响。',
          confirmColor: '#a33c37'
        });
        if (!ok.confirm) return;
        this.setData({ error: '' });
        try {
          for (const item of targets) await this._repo.deleteRecord(item.id);
          this.loadHistory();
          wx.showToast({ title: '已清理废稿', icon: 'success' });
        } catch (e) {
          this.setData({ error: e.message });
        }
      },
      openSidebar() {
        if (this.data.voiceBusy || this.data.photoBusy || !this.flushDraft()) return;
        haptics.tap();
        wx.hideKeyboard();
        this.loadHistory();
        this.setData({ sidebarOpen: true, inputFocus: false });
      },
      closeSidebar() {
        this.setData({ sidebarOpen: false });
      },
      sidebarPage(e) {
        this.closeSidebar();
        if (this.flushDraft()) openPage(this, { url: '/pages/' + e.currentTarget.dataset.page + '/index' });
      },
      refreshSwitchablePeople() {
        const account = require('./account');
        const session = account.snapshot();
        const active = account.active();
        const family = session && active && (session.families || []).find((f) => f.id === active.familyId);
        const list = ((family && family.people) || [])
          .filter((p) => p.permission === 'owner' || p.permission === 'contribute')
          .map((p) => ({
            id: p.id,
            name: p.name,
            initial: p.name.slice(0, 1),
            isSelf: !!p.isSelf,
            deceased: !!p.deceased,
            active: p.id === active.personId,
            roleLabel: p.isSelf ? '记录自己的故事' : p.deceased ? '为已故亲人补录回忆' : '代家人记录回忆'
          }));
        const cur = list.find((p) => p.active);
        this.setData({
          switchablePeople: list,
          isSelfPerson: !cur || !!cur.isSelf
        });
      },
      openPersonSwitcher() {
        if (this.data.voiceBusy || this.data.photoBusy || this.data.asking || this.data.extracting) return;
        this.refreshSwitchablePeople();
        if ((this.data.switchablePeople || []).length <= 1) return;
        haptics.tap();
        if (typeof wx !== 'undefined' && wx.hideKeyboard) wx.hideKeyboard();
        this.setData({ switcherOpen: true, inputFocus: false });
      },
      closePersonSwitcher() {
        this.setData({ switcherOpen: false });
      },
      async pickActivePerson(e) {
        const nextId = e.currentTarget.dataset.id;
        if (!nextId || this.data.switchingPerson) return;
        const account = require('./account');
        const active = account.active();
        if (active && nextId === active.personId) {
          this.setData({ switcherOpen: false });
          return;
        }
        if (!this.flushDraft()) return;
        haptics.tap();
        this.setData({ switchingPerson: true, error: '' });
        try {
          await account.select(active.familyId, nextId);
          this.setData({ switcherOpen: false, switchingPerson: false });
          this._query = {};
          this.initialize();
        } catch (err) {
          this.setData({ switchingPerson: false, error: err.message });
        }
      },
      openHistory(e) {
        if (this.data.asking || this.data.extracting || this.data.photoBusy || !this.flushDraft()) return;
        const id = e.currentTarget.dataset.id;
        haptics.tap();
        this.closeSidebar();
        if (id === this._id) return;
        const target = this._repo.read().records.find(r => r.id === id);
        if (this.canOpenChat(target)) {
          this.switchRecord(id, false);
          return;
        }
        openPage(this, { replace: true, url: '/pages/record-detail/index?id=' + id });
      },
      retrySync() {
        const repo = this._repo;
        repo
          .sync()
          .then(() => {
            if (this._active && this._repo === repo) {
              this.reload();
              this.setData({ syncError: '' });
            }
          })
          .catch((e) => {
            if (this._active && this._repo === repo) this.setData({ syncError: e.message });
          });
      },
      onReady() {
        this._ready = true;
        this._viewport = createChatViewport(this, wx);
        this._viewport.start();
        this.inputLinesChanged();
      },
      afterLayout(callback) {
        if (wx.nextTick) wx.nextTick(callback);
        else callback();
      },
      refreshViewport() {
        if (this._viewport) this._viewport.refresh();
      },
      measureScroll() {
        if (!wx.createSelectorQuery || !this._active) return;
        wx.createSelectorQuery()
          .in(this)
          .select('.conversation-scroll')
          .boundingClientRect((rect) => {
            if (rect && this._active) this._scrollViewport = rect.height;
          })
          .exec();
      },
      keyboardChanged(event) {
        if (this._viewport) this._viewport.keyboard(event);
      },
      inputFocused(event) {
        this.setData({ inputFocus: true });
        if (event.detail && event.detail.height > 0) this.keyboardChanged(event);
      },
      onResize() {
        this.refreshViewport();
      },
      inputLinesChanged(event) {
        if (event && event.detail) this._inputLines = event.detail.lineCount;
        if (!event && !this.data.draft) this._inputLines = 1;
        updateView(this, inputMetrics(this.data.readingSize || 20, this._inputLines));
        this.afterLayout(() => {
          this.measureScroll();
          if (this._followTail) this.scrollLatest();
        });
      },
      scrollChanged(event) {
        if (!this._scrollViewport || Date.now() < (this._autoScrollUntil || 0)) return;
        const detail = event.detail || {};
        this._followTail = detail.scrollHeight - detail.scrollTop - this._scrollViewport < 64;
        if (this.data.showJump === this._followTail) this.setData({ showJump: !this._followTail });
      },
      touchConversation() {
        this._autoScrollUntil = 0;
      },
      scrollLatest() {
        if (!this._active) return;
        this._followTail = true;
        this._autoScrollUntil = Date.now() + 350;
        const target = this.data.preview && !this.data.preview.confirmed ? 'story-preview' : 'conversation-end';
        this.setData({ scrollTarget: '', showJump: false });
        this.afterLayout(() => {
          if (this._active) this.setData({ scrollTarget: target });
        });
      },
      onShow() {
        this._active = true;
        if (this._viewport) this._viewport.start();
        this.loadNotifications();
        try {
          if (require('./account').active().permission === 'view') {
            this._id = null;
            this._draftDirty = false;
            this._repo = getRepository();
            this.setData({
              canChat: false, emptyChat: true, recommendations: [], stage: '', eventId: '', commentCard: null, celebrate: false,
              record: null,
              messages: [],
              answerCount: 0,
              photoCount: 0,
              draft: '',
              hasDraft: false,
              preview: null,
              continuationDone: false
            });
            return;
          }
          if (getRepository() !== this._repo) {
            this._id = null;
            this._query = {};
            this._draftDirty = false;
            this.setData({
              record: null,
              messages: [],
              answerCount: 0,
              photoCount: 0,
              draft: '',
              hasDraft: false,
              preview: null,
              targetTitle: '', stage: '', eventId: '', commentCard: null, celebrate: false,
              continuationDone: false
            });
            this.initialize();
          }
          if (!this.data.canChat) this.initialize();
          if (!this._id) {
            return;
          }
          if (!this.canOpenChat(this._repo.read().records.find(r => r.id === this._id))) {
            openPage(this, { replace: true, url: '/pages/record-detail/index?id=' + this._id });
            return;
          }
          this.syncSmartPreference();
          this.reload();
          this.restoreInlineVoice();
          this.loadRecommendations();
          if (this.data.commentCard) this.markComment(this.data.commentCard);
          if (this.data.stage === 'organizing' && !this.data.extracting) this.extract();
          this.retrySync();
          const last = this.data.messages[this.data.messages.length - 1];
          if (this.data.stage !== 'organizing' && last && last.role === 'user' && !last.command && !this.data.preview && this.data.record.status !== 'organized')
            this.ask();
        } catch (e) {
          this.setData({ error: e.message });
        }
      },
      reload() {
        const state = this._repo.read(),
          record = state.records.find((r) => r.id === this._id);
        if (!record || !record.guidance) throw new Error('这段讲述暂不可用，请返回首页重试');
        if (!this._draftDirty) {
          this._draftSources = record.guidance.draftSourceRecordIds || [];
          updateView(this, {
            draft: record.guidance.draft,
            hasDraft: !!record.guidance.draft.trim(),
            voiceDraftCount: this._draftSources.length
          });
        }

        const messages = record.guidance.messages;
        const target = record.targetEventId && state.events.find((e) => e.id === record.targetEventId);
        const previousIds = this._seenMessageIds;
        const viewMessages = messages
          .filter((m) => record.currentText.trim() || record.guidance.theme || record.targetEventId || m.role === 'user')
          .map((message) => ({
            id: message.id,
            role: message.role,
            command: message.kind === 'cardCommand',
            content: message.content,
            sources: voiceSources(message),
            enter: !!previousIds && !previousIds.has(message.id)
          }));
        this._seenMessageIds = new Set(messages.map((message) => message.id));
        const batch = state.batches
          .filter(
            (b) =>
              b.recordId === record.id &&
              b.inputVersion === record.inputVersion &&
              b.inputTextSnapshot === record.currentText
          )
          .pop();
        const event = state.events.find(e => e.id === record.guidance.eventId && e.status === 'confirmed');
        const stage = record.guidance.stage || (batch ? 'card_review' : 'time_place');
        this._record = record;
        const changed = updateView(
          this,
          {
            record: { id: record.id, status: record.status },
            photoCount: (record.photos || []).length,
            attachments: (record.attachments || []).map((a) => ({
              ...a,
              kindLabel: { photo: '照片', video: '视频', audio: '音频', document: '文档' }[a.kind] || '附件'
            })),
            text: record.currentText,
            title: record.title,
            count: record.currentText.length,
            remaining: Math.max(0, 10000 - record.currentText.length - (record.currentText ? 2 : 0)),
            messages: viewMessages,
            smart: record.guidance.smart,
            emptyChat: !viewMessages.length && !(record.photos || []).length && !(record.attachments || []).length && !batch,
            stage, eventId: event ? event.id : '', eventPhotoIds: event ? storyPhotoIds(state, event) : [],
            commentCard: record.guidance.comment || null,
            answerCount: messages.filter((m) => m.role === 'user' && m.kind !== 'cardCommand').length,
            targetTitle: target ? target.title : '',
            continuationDone:
              !!record.targetEventId && state.batches.some((b) => b.recordId === record.id && b.confirmedAt),
            preview: batch ? {
              id: batch.id, confirmed: !!batch.confirmedAt,
              candidates: batch.confirmedAt ? batch.candidates.filter(c => c.selected) : batch.candidates,
              selectedCount: batch.candidates.filter(c => c.selected).length
            } : null,
            commonPhotoIds: batch ? unassignedPhotoIds(state, record) : [],
            saveState: this._draftDirty ? '正在保存…' : '已保存到本机'
          },
          ['messages']
        );
        if (this.data.emptyChat) this.loadRecommendations();
        if (!this.data.draft) this.inputLinesChanged();
        if (
          !this.data.editingSegment && this._followTail !== false &&
          Object.keys(changed).some(
            (key) => key === 'preview' || key === 'messages' || key.startsWith('messages[')
          )
        )
          this.scrollLatest();
      },
      editDraft(e) {
        if (this.data.chooseFor) this.setData({ chooseFor: '' });
        if (!e.detail.value.trim()) this._draftSources = [];
        this.setData({
          draft: e.detail.value,
          hasDraft: !!e.detail.value.trim(),
          voiceDraftCount: this._draftSources.length,
          voiceHint: '',
          saveState: '正在保存…'
        });
        this._draftDirty = true;
        if (!e.detail.value) this.inputLinesChanged();
        clearTimeout(this._draftTimer);
        this._draftTimer = setTimeout(() => this.flushDraft(), 650);
      },
      openTarget() {
        if (this._record.targetEventId && this.flushDraft())
          openPage(this, { url: '/pages/event-detail/index?id=' + this._record.targetEventId });
      },
      flushDraft() {
        if (!this.persistSegment()) return false;
        clearTimeout(this._draftTimer);
        if (this._deleting || !this._id || !this._draftDirty) return true;
        try {
          this._repo.saveGuidedDraft(this._id, this.data.draft, this._draftSources);
          this._draftDirty = false;
          this.setData({ saveState: '已保存到本机' });
          return true;
        } catch (e) {
          this.setData({ error: e.message, saveState: '保存失败，请重试' });
          return false;
        }
      },
      flush(explicit) {
        if (!this.flushDraft()) return null;
        try {
          const record = this._repo.read().records.find((r) => r.id === this._id);
          if (explicit && record.currentText.trim())
            this._repo.saveRecord(record.id, { currentText: record.currentText }, true);
          this.reload();
          return this._record;
        } catch (e) {
          this.setData({ error: e.message });
          return null;
        }
      },
      submitDraft() {
        if (!this.data.draft.trim()) return true;
        if (!this.flushDraft()) return false;
        try {
          const record = this._repo.read().records.find((r) => r.id === this._id);
          if (isPauseRequest(this.data.draft)) {
            this._repo.saveGuidedDraft(this._id, '');
            this._draftSources = [];
            this.setData({
              draft: '',
              hasDraft: false,
              voiceDraftCount: 0,
              error: '',
              notice: '好的，先讲到这里。已经保存到本机，随时可以回来继续。'
            });
            this.reload();
            return true;
          }
          this._followTail = true;
          this._repo.appendGuidedAnswer(this._id, this.data.draft, record.guidance.version, this._draftSources);
          this.setData({ supplementing: false });
          this._draftSources = [];
          this.setData({
            draft: '',
            hasDraft: false,
            voiceDraftCount: 0,
            voiceHint: '',
            error: '',
            notice: '',
            canManualOrganize: false
          });
          this.reload();
          return true;
        } catch (e) {
          this.setData({ error: e.message });
          return false;
        }
      },
      async send() {
        if (this.cardBlocked() || !this.data.draft.trim()) return;
        const text = this.data.draft.trim();
        if (card.organizeRequest.test(text)) return this.organize();
        if (!this.data.preview && this.data.answerCount > 0 && isFinishRequest(text)) {
          return this.requestEarlyStop(true);
        }
        if (this.data.preview && !this.data.preview.confirmed && !isPauseRequest(this.data.draft)) {
          return this.targetSegment(card.photoRequest.test(text) ? 'photoCommand' : 'edit');
        }
        const paused = isPauseRequest(this.data.draft);
        if (this.submitDraft() && !paused) {
          if (this._autoArchiveAfterNext) {
            this._autoArchiveAfterNext = false;
            this.setData({ earlyStopPrompt: false });
            return this.organize();
          }
          await this.ask();
        }
      },
      async requestEarlyStop(fromPhrase = false) {
        if (this.cardBlocked()) return;
        if (fromPhrase && this.data.draft.trim()) {
          this._repo.saveGuidedDraft(this._id, '');
          this._draftSources = [];
          this._draftDirty = false;
          this.setData({ draft: '', hasDraft: false, voiceDraftCount: 0 });
        }
        const record = this._repo.read().records.find((r) => r.id === this._id);
        if (!record || !record.currentText.trim()) {
          this.setData({ error: '先讲一句你想留下的话，再归档故事。' });
          return;
        }
        if (!hasTimeCue(record) && !this.data.earlyStopPrompt) {
          this.setData({ earlyStopPrompt: true, attachTrayOpen: false, notice: '' });
          this.scrollLatest();
          return;
        }
        this.setData({ earlyStopPrompt: false });
        return this.organize();
      },
      focusTimeSupplement() {
        haptics.tap();
        this._autoArchiveAfterNext = true;
        this.setData({ earlyStopPrompt: false, inputFocus: !this.data.voiceMode });
      },
      forceOrganize() {
        haptics.tap();
        this._autoArchiveAfterNext = false;
        this.setData({ earlyStopPrompt: false });
        return this.organize();
      },
      skipQuestion() {
        if (!this.data.asking) return;
        ++this._epoch;
        if (this._followup) this._followup.abort();
        this._followup = null;
        this.setData({ asking: false });
        try {
          this.basicQuestion(this._repo.read().records.find((r) => r.id === this._id));
          this.reload();
          this.setData({ notice: '已跳过这次等待，可以接着讲，也可以整理故事。' });
        } catch (e) {
          this.setData({ error: e.message });
        }
      },
      basicQuestion(record) {
        const reply = nextInterview(record);
        this._repo.appendGuidedQuestion(record.id, reply.question, record.guidance.version, 'basic', reply.stage);
      },
      async ask() {
        if (this.data.asking || this.data.extracting || this.data.voiceBusy || !this._id) return;
        let record;
        try {
          record = this.syncSmartPreference();
          if (!record.guidance.smart || ['feeling', 'supplement_confirm'].includes(record.guidance.stage)) {
            this.basicQuestion(record);
            this.reload();
            return;
          }
        } catch (e) {
          this.setData({ error: e.message });
          return;
        }
        const epoch = ++this._epoch;
        this.setData({ asking: true, error: '', notice: '' });
        try {
          this._followup = api.guide({ recordId: record.id, guidanceVersion: record.guidance.version });
          const reply = await this._followup;
          if (!this._active || epoch !== this._epoch) return;
          this._repo.appendGuidedQuestion(record.id, reply.question, record.guidance.version, 'ai', reply.stage);
          this.reload();
        } catch (e) {
          if (!this._active || epoch !== this._epoch) return;
          try {
            const current = this._repo.read().records.find((r) => r.id === this._id);
            if (current.guidance.version === record.guidance.version) {
              this.basicQuestion(current);
              this.reload();
            }
            this.setData({ notice: '智能追问暂不可用，已使用基础引导。你的讲述已保留。' });
          } catch (failure) {
            this.setData({ error: failure.message });
          }
        } finally {
          if (epoch === this._epoch) {
            this._followup = null;
            if (this._active) this.setData({ asking: false });
          }
        }
      },
      syncSmartPreference() {
        const enabled = readPreferences().smartFollowup;
        let record = this._repo.read().records.find((r) => r.id === this._id);
        if (!record || !record.guidance) throw new Error('对话不存在，请返回后重新打开');
        if (!['photo_prompt', 'completed'].includes(record.guidance.stage) && record.guidance.smart !== enabled) record = this._repo.setGuidedSmart(this._id, enabled);
        if (this.data.smart !== enabled) this.setData({ smart: enabled });
        return record;
      },
      settings() {
        if (this.data.voiceBusy || !this.flush(false)) return;
        openPage(this, { url: '/pages/settings/index' });
      },
      save() {
        if (this.flush(false)) wx.showToast({ title: '已保存到本机', icon: 'success' });
      },
      more() {
        if (
          this.data.asking ||
          this.data.extracting ||
          this.data.voiceBusy ||
          this.data.photoBusy ||
          !this._id ||
          this._deleting
        )
          return;
        wx.hideKeyboard();
        this.setData({
          inputFocus: false,
          showMore: true,
          canDeleteChat: require('./account').canDeleteRecord(this._id)
        });
      },
      closeMore() {
        this.setData({ showMore: false });
      },
      blockMenu() {},
      menuAction(e) {
        this.closeMore();
        const action = e.currentTarget.dataset.action;
        if (action === 'delete') {
          this.setData({ deleteRecordId: this._id }, () => this.selectComponent('#chat-delete').open());
        } else if (action === 'save') this.save();
        else if (action === 'detail') this.detail();
        else if (action === 'settings') this.settings();
      },
      beforeChatDelete() {
        this._deleting = true;
        clearTimeout(this._draftTimer);
      },
      chatDeleteFailed() {
        this._deleting = false;
        if (this._active && this._draftDirty) this.flushDraft();
      },
      chatDeleted() {
        this._id = null;
        this._draftDirty = false;
        this._dirty = false;
        this.setData({ record: null, draft: '', hasDraft: false });
      },
      supplement() { haptics.tap(); this.setData({ supplementing: true, inputFocus: !this.data.voiceMode }); },
      async addStoryPhotos() {
        if (this.cardBlocked() || this._adding || this.data.stage !== 'photo_prompt') return;
        this._adding = true;
        try {
          const added = await this.selectComponent('#story-photos').choose();
          if (added && added.length && this._active) this.completeStory();
        } finally { this._adding = false; }
      },
      completeStory() {
        if (this.cardBlocked() || this.data.stage !== 'photo_prompt') return;
        try { haptics.success(); this._repo.setInterviewStage(this._id, 'completed'); this.reload(); this.setData({ celebrate: true }); }
        catch (e) { this.setData({ error: e.message }); }
      },
      museum() { openPage(this, { url: '/pages/museum/index' }); },
      newConversation() {
        if (
          this.data.asking ||
          this.data.extracting ||
          this.data.voiceBusy ||
          this.data.photoBusy ||
          !this.flushDraft()
        )
          return;
        haptics.tap();
        this.closeSidebar();
        const next = findEmptyRecord(this._repo.read(), require('./account')) || this._repo.createGuidedRecord();
        this._pool = shuffled();
        this.switchRecord(next.id, false);
      },
      async loadNotifications() {
        try {
          const result = await require('./cloudClient').call('notifications');
          if (this._active && result && result.notifications) {
            const unread = result.notifications.filter((n) => !n.read);
            this._comments = unread;
            this.setData({ unreadCount: unread.length });
            this.loadRecommendations();
          }
        } catch (e) {
          /* The notification page provides an explicit retry on network failure. */
        }
      },
      notifications() {
        if (!this.data.voiceBusy && !this.data.photoBusy && this.flushDraft())
          openPage(this, { url: '/pages/notifications/index' });
      },
      toggleAttachTray() {
        if (this.cardBlocked() || this.data.attachBusy) return;
        haptics.tap();
        const next = !this.data.attachTrayOpen;
        if (next) wx.hideKeyboard();
        this.setData({ attachTrayOpen: next, inputFocus: false });
      },
      addPhoto() {
        this.setData({ attachTrayOpen: false });
        if (this.cardBlocked()) return;
        if (this.data.preview && !this.data.preview.confirmed && this.data.preview.candidates.length) return this.targetSegment('photo');
        if (!this.data.voiceBusy && !this.data.asking && !this.data.extracting && this.flushDraft()) {
          this.setData({ inputFocus: false });
          wx.hideKeyboard();
          this.selectComponent('#chat-photos').choose();
        }
      },
      async pickAttachment(e) {
        const kind = e.currentTarget.dataset.kind;
        this.setData({ attachTrayOpen: false });
        if (kind === 'photo') return this.addPhoto();
        if (this.cardBlocked() || this.data.attachBusy || !this._id || !this.flushDraft()) return;
        if ((this.data.attachments || []).length >= 6) {
          this.setData({ error: '每段记录最多添加 6 个附件' });
          return;
        }
        this.setData({ attachBusy: true, error: '' });
        try {
          let tempFilePath = '', fileName = '', size = 0, duration = 0;
          if (kind === 'video') {
            const res = await new Promise((resolve, reject) =>
              wx.chooseMedia({ count: 1, mediaType: ['video'], maxDuration: 60, sourceType: ['album', 'camera'], success: resolve, fail: reject })
            );
            const file = res.tempFiles && res.tempFiles[0];
            if (!file) return;
            if (file.size > 30 * 1024 * 1024) throw new Error('视频大小不能超过 30MB');
            tempFilePath = file.tempFilePath;
            fileName = '视频片段.mp4';
            size = file.size || 0;
            duration = Math.round((file.duration || 0) * 1000);
          } else {
            const ext = kind === 'audio' ? ['mp3', 'm4a', 'wav'] : ['pdf', 'doc', 'docx', 'txt', 'md'];
            const res = await new Promise((resolve, reject) =>
              wx.chooseMessageFile({ count: 1, type: 'file', extension: ext, success: resolve, fail: reject })
            );
            const file = res.tempFiles && res.tempFiles[0];
            if (!file) return;
            const max = kind === 'audio' ? 10 * 1024 * 1024 : 15 * 1024 * 1024;
            if (file.size > max) throw new Error(kind === 'audio' ? '音频不能超过 10MB' : '文档不能超过 15MB');
            tempFilePath = file.path;
            fileName = file.name || (kind === 'audio' ? '音频附件.mp3' : '文档附件');
            size = file.size || 0;
          }
          await this._repo.sync();
          const cloud = require('./cloudClient');
          const asset = await cloud.call('reserveAsset', {
            personId: this._personId,
            uploadId: uid(kind),
            kind,
            fileName
          });
          const ticket = await cloud.call('assetUploadTicket', { assetId: asset.id });
          const uploaded = await require('./cloudUpload').upload(ticket, tempFilePath);
          const ready = await cloud.call('finalizeAsset', { assetId: asset.id, fileID: uploaded.fileID });
          this._repo.attachAttachment(this._id, {
            assetId: ready.id,
            fileID: ready.fileID,
            kind,
            name: fileName,
            size,
            duration
          });
          await this._repo.sync();
          if (this._active) {
            this.reload();
            this.scrollLatest();
            wx.showToast({ title: '附件已添加', icon: 'success' });
          }
        } catch (err) {
          if (this._active && !/cancel/i.test(err.errMsg || '')) this.setData({ error: err.message || '附件上传失败，请重试' });
        } finally {
          if (this._active) this.setData({ attachBusy: false });
        }
      },
      async openAttachment(e) {
        const assetId = e.currentTarget.dataset.id;
        const item = (this.data.attachments || []).find((a) => a.assetId === assetId);
        if (!item) return;
        try {
          const { url } = await require('./cloudClient').call('assetURL', { assetId });
          if (item.kind === 'video') {
            wx.previewMedia({ sources: [{ url, type: 'video' }] });
          } else if (item.kind === 'audio') {
            if (this._attachAudio) this._attachAudio.destroy();
            this._attachAudio = wx.createInnerAudioContext();
            this._attachAudio.src = url;
            this._attachAudio.play();
            wx.showToast({ title: '正在播放音频', icon: 'none' });
          } else {
            const downloaded = await new Promise((resolve, reject) =>
              wx.downloadFile({ url, success: resolve, fail: reject })
            );
            wx.openDocument({ filePath: downloaded.tempFilePath });
          }
        } catch (err) {
          this.setData({ error: err.message || '暂无法打开该附件' });
        }
      },
      removeAttachment(e) {
        const assetId = e.currentTarget.dataset.id;
        if (!this._id || !assetId) return;
        try {
          this._repo.removeAttachment(this._id, assetId);
          this.reload();
        } catch (err) {
          this.setData({ error: err.message });
        }
      },
      toggleSyncToFamily(e) {
        this.setData({ syncToFamilyChecked: !!e.detail.value.length });
      },
      async syncCurrentStoryToFamily() {
        const eventId = this.data.eventId;
        if (!eventId) return;
        const state = this._repo.read();
        const event = state.events.find((e) => e.id === eventId);
        const session = require('./account').snapshot();
        if (!event || !session || !session.familyId) return;
        try {
          const photos = storyPhotoIds(state, event);
          await require('./cloudClient').call('syncToFamilyHall', {
            familyId: session.familyId,
            requestId: uid('sync'),
            category: '家族大事照',
            title: event.title,
            description: event.summary.slice(0, 480),
            year: (event.time && event.time.startYear) || null,
            location: event.location || '',
            photoAssetId: photos[0] || '',
            personId: state.person.id,
            eventId: event.id
          });
          wx.showToast({ title: '已收入家庭资料库', icon: 'success' });
        } catch (err) {
          this.setData({ error: err.message });
        }
      },
      photoState(e) {
        this.setData({ photoBusy: e.detail.busy });
      },
      photosChanged() {
        if (this._active) {
          this.reload();
          this.scrollLatest();
        }
      },
      async organize() {
        if (this.cardBlocked()) return;
        if (card.organizeRequest.test(this.data.draft.trim())) {
          if (!this.data.text.trim()) { this.setData({ error: '先讲一句你想留下的话，再整理故事。' }); return; }
          if (!this.sendCardCommand()) return;
        }
        if (!this.data.draft.trim() && this.data.preview) { this.scrollLatest(); return; }
        if (!this.submitDraft()) return;
        if (!this.data.text.trim()) {
          this.setData({ error: '先讲一句你想留下的话，再整理故事。' });
          return;
        }
        return this.extract();
      },
      async extract() {
        if (this.data.asking || this.data.extracting || this.data.voiceBusy || !this.data.text.trim()) return;
        const record = this.flush(true);
        if (!record) return;
        try { this._repo.setInterviewStage(record.id, 'organizing'); } catch (err) { this.setData({ error: err.message }); return; }
        const epoch = ++this._epoch;
        this.setData({ extracting: true, stage: 'organizing', error: '', canManualOrganize: false });
        this.scrollLatest();
        try {
          this._request = api.extract({
            recordId: record.id,
            text: record.currentText,
            inputVersion: record.inputVersion,
            person: {
              name: this.data.person.name,
              birthYear: this.data.person.birthYear,
              bio: this.data.person.bio
            }
          });
          const result = await this._request;
          if (!this._active || epoch !== this._epoch) return;
          if (result.events.length !== 1) throw new Error('未获得完整故事，请重试或用原文核对');
          this._repo.storeBatch(record.id, record.inputVersion, record.currentText, result.events);
          this.reload();
          this.setData({ notice: '', chooseFor: '' });
          this.scrollLatest();
        } catch (e) {
          if (this._active && epoch === this._epoch) {
            this._repo.setInterviewStage(record.id, 'supplement_confirm');
            this.reload();
            this.setData({ error: e.message, canManualOrganize: true });
          }
        } finally {
          if (epoch === this._epoch) {
            this._request = null;
            if (this._active) this.setData({ extracting: false });
          }
        }
      },
      manualOrganize() {
        if (this.data.asking || this.data.extracting || this.data.voiceBusy || !this.submitDraft()) return;
        try {
          const r = this._record, text = r.currentText.trim();
          this._repo.storeBatch(r.id, r.inputVersion, r.currentText, [{
            title: (r.guidance.theme || text).slice(0, 32), summary: text, evidenceQuote: text.slice(0, 200),
            time: require('./repository').emptyTime(), location: null, people: [], issues: [], type: '回忆'
          }]);
          this.showBatch();
        } catch (e) { this.setData({ error: e.message }); }
      },
      source(e) {
        openPage(this, { url: '/pages/record-detail/index?id=' + e.currentTarget.dataset.id });
      },
      showBatch() {
        this.reload();
        this.setData({ notice: '', error: '', canManualOrganize: false });
        this.scrollLatest();
      },
      cleanup() {
        if (this._viewport) this._viewport.stop();
        if (this._commentPlayer) { this._commentPlayer.destroy(); this._commentPlayer = null; }
        this.cleanupInlineVoice();
        this.flushDraft();
        this._active = false;
        this._epoch++;
        if (this._followup) this._followup.abort();
        if (this._request) this._request.abort();
        this._followup = null;
        this._request = null;
        clearTimeout(this._draftTimer);
        this.setData({
          asking: false,
          extracting: false,
          inputFocus: false,
          keyboardOpen: false,
          keyboardInset: 0,
          cardRevising: false
        });
      },
      onHide() {
        this.cleanup();
      },
      onUnload() {
        this.cleanup();
      }
    })
  );
};
