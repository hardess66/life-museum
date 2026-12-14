const { readablePage } = require('../../services/reading');
const { openPage } = require('../../utils/navigation');
const { modal } = require('../../utils/page');
const { options, kinds, kindValues } = require('../../services/relationshipOptions');
const { graph } = require('../../services/relationshipGraph');
const account = require('../../services/account');
const cloud = require('../../services/cloudClient');
const haptics = require('../../utils/haptics');

Page(
  readablePage({
    data: {
      options,
      kinds,
      kindIndex: 0,
      relationIndex: 0,
      targetIndex: 0,
      view: 'tree',
      families: [],
      familyId: '',
      focusId: '',
      focusName: '',
      focusIsSelf: true,
      expandAll: false,
      hiddenBranchCount: 0,
      partnerLinks: [],
      activePartnerLinkId: '',
      partnerTreeMeta: null,
      showQuickMenu: false,
      selectedId: '',
      busy: false,
      error: ''
    },
    onLoad(q) {
      this.setData({ familyId: (q && q.familyId) || '', activePartnerLinkId: (q && q.partnerLinkId) || '' });
    },
    async onShow() {
      if (!account.snapshot()) {
        wx.reLaunch({ url: '/pages/login/index' });
        return;
      }
      this.render();
      try {
        await account.refresh();
        await this.loadPartnerLinks();
        this.render();
      } catch (e) {
        this.setData({ error: e.message });
      }
    },
    async loadPartnerLinks() {
      const session = account.snapshot();
      const familyId = this.data.familyId || (session && session.familyId);
      if (!familyId) return;
      try {
        const res = await cloud.call('listPartnerLinks', { familyId });
        const active = (res.links || []).filter((l) => l.status === 'active');
        this.setData({ partnerLinks: active });
        if (this.data.activePartnerLinkId) {
          if (active.some((l) => l.id === this.data.activePartnerLinkId)) {
            await this.fetchPartnerTree(familyId, this.data.activePartnerLinkId);
          } else {
            this._partnerTree = null;
            this.setData({ activePartnerLinkId: '', partnerTreeMeta: null });
          }
        }
      } catch (ignored) {
        this.setData({ partnerLinks: [] });
      }
    },
    async fetchPartnerTree(familyId, linkId) {
      const data = await cloud.call('partnerLinkedTree', { familyId, linkId });
      this._partnerTree = data;
      this.setData({
        partnerTreeMeta: {
          familyAName: data.familyA.name,
          familyBName: data.familyB.name,
          sharedChildrenCount: (data.sharedChildPairs || []).length
        }
      });
    },
    async switchPartnerLink(e) {
      const linkId = e.currentTarget.dataset.id || '';
      haptics.tap();
      if (!linkId) {
        this._partnerTree = null;
        this.setData({ activePartnerLinkId: '', partnerTreeMeta: null, selectedId: '', focusId: '' });
        this.render();
        return;
      }
      this.setData({ busy: true, error: '' });
      try {
        await this.fetchPartnerTree(this.data.familyId, linkId);
        this.setData({ activePartnerLinkId: linkId, selectedId: '', focusId: '', expandAll: true });
        this.render();
      } catch (err) {
        this.setData({ error: err.message });
      } finally {
        this.setData({ busy: false });
      }
    },
    render() {
      const session = account.snapshot();
      if (!session) return;
      const f =
        session.families.find((fam) => fam.id === (this.data.familyId || session.familyId)) ||
        session.families[0];
      if (!f) {
        wx.reLaunch({ url: '/pages/family/index' });
        return;
      }
      this._family = f;
      const sourceFamily = this.data.activePartnerLinkId && this._partnerTree ? this._partnerTree : f;
      const g = graph(sourceFamily, {
        focusId: this.data.focusId || undefined,
        focusOnly: !this.data.expandAll && !this.data.activePartnerLinkId
      });
      this._graph = g;
      const all = g.byId;
      const focusNode = g.focusId ? all.get(g.focusId) : null;
      const other = (g.otherRelations || [])
        .filter((r) => all.has(r.source) && all.has(r.target))
        .map((r) => ({
          ...r,
          description: (all.get(r.source) || {}).name + '是' + (all.get(r.target) || {}).name + '的' + r.label
        }));
      const useCanvas = g.nodes.length > 60;
      this.setData(
        {
          families: session.families,
          familyId: f.id,
          familyName: f.name,
          hasServerTree: Array.isArray(f.edges),
          unlinked: g.unlinked,
          canEdit: !this.data.activePartnerLinkId && (f.adminId ? f.adminId === session.user.id : f.role === 'owner'),
          focusId: g.focusId || '',
          focusName: focusNode ? focusNode.name : '',
          focusIsSelf: !focusNode || !!focusNode.isSelf,
          hiddenBranchCount: g.hiddenBranchCount || 0,
          useCanvas,
          width: g.width,
          height: g.height,
          nodes: useCanvas ? [] : g.nodes,
          lines: useCanvas ? [] : g.lines,
          labels: g.labels,
          groups: g.groups,
          other,
          personCount: sourceFamily.people.length,
          storyCount: f.people.reduce((n, p) => n + (p.nodeCount || 0), 0),
          error: ''
        },
        () => this.initCanvas()
      );
      if (this.data.selectedId) this.showPerson(this.data.selectedId);
    },
    toggleExpandAll() {
      haptics.tap();
      this.setData({ expandAll: !this.data.expandAll });
      this.render();
    },
    setFocusPerson() {
      if (!this.data.selectedId) return;
      haptics.tap();
      this.setData({ focusId: this.data.selectedId, selectedId: '', editing: false });
      this.render();
    },
    resetFocus() {
      haptics.tap();
      this.setData({ focusId: '' });
      this.render();
    },
    openPartnerManage() {
      openPage(this, { url: '/pages/family-manage/index?familyId=' + this.data.familyId });
    },
    familyChange(e) {
      this._offset = { x: 0, y: 0 };
      this._partnerTree = null;
      this.setData({
        familyId: this.data.families[Number(e.detail.value)].id,
        activePartnerLinkId: '',
        partnerTreeMeta: null,
        focusId: '',
        selectedId: '',
        editing: false,
        scrollX: 0,
        scrollY: 0
      });
      this.loadPartnerLinks().then(() => this.render());
    },
    toggleView() {
      this._offset = { x: 0, y: 0 };
      this.setData({ scrollX: 0, scrollY: 0, view: this.data.view === 'tree' ? 'list' : 'tree' }, () =>
        this.initCanvas()
      );
    },
    select(e) {
      this.showPerson(e.currentTarget.dataset.id);
    },
    showPerson(id) {
      const g = this._graph,
        p = g.byId.get(id);
      if (!p) {
        this.close();
        return;
      }
      const member = this._family.people.find((n) => n.id === id) || { permission: 'none' };
      const nearby = (g.neighbors.get(id) || []).map((n) => ({
        id: n.edge.id,
        name: g.byId.get(n.id).name,
        role: n.step === 0 ? '配偶' : n.step === 1 ? '子女' : '父母',
        kind: { adoptive: '收养', step: '继亲' }[n.edge.kind] || ''
      }));
      const cat = g.kinshipCategory(id);
      this.setData({
        selectedId: id,
        selected: {
          ...p,
          kin: g.kinship(id),
          kinCategoryLabel: cat.label,
          permission: member.permission,
          claimed: !!member.claimed,
          inOwnFamily: this._family.people.some((n) => n.id === id),
          canInvite: !p.deceased && member.canInvite
        },
        nearby,
        editing: false,
        error: ''
      });
    },
    close() {
      this.setData({ selectedId: '', editing: false });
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
      const activePersonId = (account.snapshot() && account.snapshot().personId) || '';
      if (action === 'moment') {
        openPage(this, { url: '/pages/museum/index?tab=moments&create=1' });
      } else if (action === 'memorial') {
        openPage(this, { url: '/pages/memorials/index?personId=' + encodeURIComponent(activePersonId) + '&create=1' });
      } else if (action === 'milestone') {
        openPage(this, { url: '/pages/editor/index' });
      } else if (action === 'relation') {
        if (!this.data.canEdit) {
          this.setData({ error: '只有家庭管理员可以添加家人关系' });
          return;
        }
        openPage(this, { url: '/pages/profile/index?create=1&familyId=' + this.data.familyId });
      }
    },
    add() {
      if (!this.data.canEdit) return;
      const p = this.data.selected;
      let url = '/pages/profile/index?create=1&familyId=' + this.data.familyId;
      if (!this.data.selectedId) {
        openPage(this, { url });
        return;
      }
      if (p.placeholder) {
        openPage(this, { url: url + '&placeholder=' + p.id });
        return;
      }
      wx.showActionSheet({
        itemList: options,
        success: (r) =>
          openPage(this, {
            url: url + '&relationTo=' + p.id + '&label=' + encodeURIComponent(options[r.tapIndex])
          })
      });
    },
    invite() {
      openPage(this, {
        url: '/pages/collaboration/index?familyId=' + this.data.familyId + '&personId=' + this.data.selectedId
      });
    },
    renameSelf() {
      if (!this.data.selected.isSelf || this.data.busy) return;
      modal({ title: '修改称呼', editable: true, content: this.data.selected.name }).then(async (r) => {
        if (!r.confirm) return;
        this.setData({ busy: true });
        try {
          await cloud.call('updateIdentity', {
            personId: this.data.selectedId,
            name: r.content
          });
          await account.refresh();
          this.render();
        } catch (e) {
          this.setData({ error: e.message });
        } finally {
          this.setData({ busy: false });
        }
      });
    },
    async openSelected(e) {
      if (this.data.busy) return;
      this.setData({ busy: true });
      try {
        await account.select(this.data.familyId, this.data.selectedId);
        const page = e.currentTarget.dataset.page;
        if (page === 'museum') wx.reLaunch({ url: '/pages/museum/index' });
        else if (page === 'memorials') openPage(this, { url: '/pages/memorials/index?personId=' + encodeURIComponent(this.data.selectedId) });
        else openPage(this, { url: '/pages/profile/index' });
      } catch (err) {
        this.setData({ error: err.message });
      } finally {
        this.setData({ busy: false });
      }
    },
    edit(e) {
      const r = (this._graph.otherRelations || []).find((row) => row.id === e.currentTarget.dataset.other);
      if (r) this.showPerson(r.source);
      const targets = this._family.people.filter((p) => p.id !== this.data.selectedId);
      if (!targets.length) return;
      this.setData({
        editing: true,
        targets,
        otherId: r ? r.id : '',
        targetIndex: Math.max(
          0,
          targets.findIndex((p) => r && p.id === r.target)
        ),
        relationIndex: 0,
        kindIndex: 0
      });
    },
    choose(e) {
      this.setData({ [e.currentTarget.dataset.field]: Number(e.detail.value) });
    },
    async save() {
      const d = this.data;
      if (!d.targets[d.targetIndex]) return;
      await this.change({
        source: d.selectedId,
        target: d.targets[d.targetIndex].id,
        label: options[d.relationIndex],
        kind: kindValues[d.kindIndex],
        otherId: d.otherId
      });
    },
    async remove(e) {
      const edgeId = e.currentTarget.dataset.id;
      if ((await modal({ title: '删除这条关系？', content: '家人和故事会保留。' })).confirm)
        await this.change({ edgeId, remove: true });
    },
    async change(input) {
      if (this.data.busy) return;
      this.setData({ busy: true, error: '' });
      try {
        await account.setRelation({ familyId: this.data.familyId, ...input });
        this.render();
      } catch (e) {
        this.setData({ error: e.message });
      } finally {
        this.setData({ busy: false });
      }
    },
    initCanvas() {
      if (!this.data.useCanvas || this.data.view !== 'tree') return;
      wx.createSelectorQuery()
        .in(this)
        .select('#tree-canvas')
        .fields({
          node: true,
          size: true,
          computedStyle: ['color', 'backgroundColor', 'borderTopColor', 'outlineColor']
        })
        .exec(([r]) => {
          if (!r || !r.node) return;
          const c = r.node,
            scale = wx.getWindowInfo().pixelRatio || 1;
          c.width = Math.round(r.width * scale);
          c.height = Math.round(r.height * scale);
          this._ctx = c.getContext('2d');
          this._ctx.scale(scale, scale);
          this._bounds = r;
          this._canvasNode = c;
          this._avatars = new Map();
          this.paint();
        });
    },
    scrolled(e) {
      this._offset = { x: e.detail.scrollLeft, y: e.detail.scrollTop };
      this.paint();
    },
    paint() {
      const ctx = this._ctx,
        b = this._bounds;
      if (!ctx || !b || this.data.view !== 'tree' || !this.data.useCanvas) return;
      const { x, y } = this._offset || { x: 0, y: 0 };
      ctx.clearRect(0, 0, b.width, b.height);
      ctx.save();
      ctx.translate(-x, -y);
      ctx.strokeStyle = b.borderTopColor;
      for (const line of this._graph.lines) {
        ctx.beginPath();
        ctx.setLineDash(line.dashed ? [4, 4] : []);
        ctx.moveTo(line.x1, line.y1);
        ctx.lineTo(line.x2, line.y2);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const size = this.data.readingSize || 20;
      for (const label of this._graph.labels) {
        ctx.font = size - 6 + 'px sans-serif';
        const labelWidth = ctx.measureText(label.text).width + 8;
        ctx.fillStyle = b.backgroundColor;
        ctx.fillRect(label.x - labelWidth / 2, label.y - 12, labelWidth, 24);
        ctx.fillStyle = b.color;
        ctx.fillText(label.text, label.x, label.y);
      }
      const catColor = { direct: '#252b32', collateral: '#426653', spouse: '#8c4b47', inlaw: '#785321', self: '#252b32', other: '#8a9097' };
      for (const p of this._graph.nodes) {
        if (p.x < x - 58 || p.x > x + b.width + 58 || p.y < y - 60 || p.y > y + b.height + 30) continue;
        ctx.fillStyle = p.deceased ? b.borderTopColor : b.outlineColor;
        ctx.strokeStyle = catColor[p.kinCategory] || b.borderTopColor;
        ctx.lineWidth = p.isFocus ? 2.5 : 1.5;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 23, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = b.color;
        ctx.font = size + 'px sans-serif';
        if (p.avatar && !this._avatars.has(p.avatar)) {
          const image = this._canvasNode.createImage(),
            cache = this._avatars;
          cache.set(p.avatar, null);
          image.onload = () => {
            cache.set(p.avatar, image);
            if (this._avatars === cache) this.paint();
          };
          image.src = p.avatar;
        }
        const avatar = this._avatars.get(p.avatar);
        if (avatar) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(p.x, p.y, 22, 0, Math.PI * 2);
          ctx.clip();
          ctx.globalAlpha = p.deceased ? 0.55 : 1;
          ctx.drawImage(avatar, p.x - 22, p.y - 22, 44, 44);
          ctx.restore();
        } else ctx.fillText(p.initial, p.x, p.y);
        ctx.fillStyle = b.backgroundColor;
        ctx.fillRect(p.x - 54, p.y + 24, 108, p.isSelf || p.kin || p.deceased ? 46 : 28);
        ctx.fillStyle = b.color;
        ctx.font = size - 4 + 'px sans-serif';
        ctx.fillText(p.name, p.x, p.y + 38, 108);
        if (p.isSelf || p.kin || p.deceased)
          ctx.fillText(
            [p.kin || (p.isSelf ? '本人' : ''), p.deceased ? '故' : ''].filter(Boolean).join(' '),
            p.x,
            p.y + 58
          );
      }
      ctx.restore();
    },
    canvasTap(e) {
      if (!this.data.useCanvas) return;
      const t = e.changedTouches && e.changedTouches[0];
      if (!t) return;
      wx.createSelectorQuery()
        .in(this)
        .select('#tree-scroll')
        .boundingClientRect((r) => {
          if (!r) return;
          const offset = this._offset || { x: 0, y: 0 },
            x = t.clientX - r.left + offset.x,
            y = t.clientY - r.top + offset.y;
          const p = this._graph.nodes.find((n) => Math.abs(n.x - x) < 53 && y > n.y - 25 && y < n.y + 62);
          if (p) this.showPerson(p.id);
        })
        .exec();
    }
  })
);
