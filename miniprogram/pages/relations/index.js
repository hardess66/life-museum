const { readablePage } = require('../../services/reading');
const { openPage } = require('../../utils/navigation');
const { modal } = require('../../utils/page');
const { options, kinds, kindValues } = require('../../services/relationshipOptions');
const { graph, NODE_W, NODE_H } = require('../../services/relationshipGraph');
const account = require('../../services/account');
const cloud = require('../../services/cloudClient');
const haptics = require('../../utils/haptics');

const ZOOM_STEPS = [0.75, 0.9, 1, 1.15, 1.3];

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
      kinCounts: { direct: 0, collateral: 0, spouse: 0, inlaw: 0 },
      expandAll: true,
      hiddenBranchCount: 0,
      partnerLinks: [],
      activePartnerLinkId: '',
      partnerTreeMeta: null,
      conflicts: [],
      zoom: 1,
      zoomPct: 100,
      stageWidth: 340,
      stageHeight: 220,
      scrollX: 0,
      scrollY: 0,
      guides: [],
      unions: [],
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
      this.render(true);
      try {
        await account.refresh();
        await this.loadPartnerLinks();
        this.render(true);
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
        this.render(true);
        return;
      }
      this.setData({ busy: true, error: '' });
      try {
        await this.fetchPartnerTree(this.data.familyId, linkId);
        this.setData({ activePartnerLinkId: linkId, selectedId: '', focusId: '', expandAll: true });
        this.render(true);
      } catch (err) {
        this.setData({ error: err.message });
      } finally {
        this.setData({ busy: false });
      }
    },
    render(shouldCenter = false) {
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
      const conflicts = (g.conflicts || []).map((c, i) => ({
        id: (c.edge && c.edge.id) || 'c_' + i,
        summary: (c.cycleNames || []).join(' → ')
      }));
      const zoom = this.data.zoom || 1;
      const stageWidth = Math.max(320, Math.ceil(g.width * zoom));
      const stageHeight = Math.max(180, Math.ceil(g.height * zoom));
      const useCanvas = g.nodes.length > 60;
      const lines = useCanvas
        ? []
        : g.lines.map((l) => ({
            ...l,
            inlineStyle: this.lineStyle(l)
          }));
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
          kinCounts: g.kinCounts || { direct: 0, collateral: 0, spouse: 0, inlaw: 0 },
          hiddenBranchCount: g.hiddenBranchCount || 0,
          conflicts,
          useCanvas,
          width: g.width,
          height: g.height,
          stageWidth,
          stageHeight,
          guides: useCanvas ? [] : g.guides,
          unions: useCanvas ? [] : g.unions,
          nodes: useCanvas ? [] : g.nodes,
          lines,
          labels: useCanvas ? [] : g.labels,
          groups: g.groups,
          other,
          personCount: sourceFamily.people.length,
          storyCount: f.people.reduce((n, p) => n + (p.nodeCount || 0), 0),
          error: ''
        },
        () => {
          this.initCanvas();
          if (shouldCenter) this.centerOnFocus();
        }
      );
      if (this.data.selectedId) this.showPerson(this.data.selectedId);
    },
    lineStyle(l) {
      const pos = 'left:' + l.left + 'px;top:' + l.top + 'px;width:' + l.width + 'px;height:' + l.height + 'px;';
      if (l.styleType === 'solid') return pos + 'background:' + l.color + ';';
      const style = l.styleType === 'dotted' ? 'dotted' : 'dashed';
      if (l.orientation === 'h') return pos + 'background:transparent;border-top:2px ' + style + ' ' + l.color + ';';
      return pos + 'background:transparent;border-left:2px ' + style + ' ' + l.color + ';';
    },
    zoomStep(e) {
      const dir = Number(e.currentTarget.dataset.dir || 0);
      const idx = ZOOM_STEPS.findIndex((z) => Math.abs(z - this.data.zoom) < 0.01);
      const curIdx = idx >= 0 ? idx : 2;
      const nextIdx = Math.max(0, Math.min(ZOOM_STEPS.length - 1, curIdx + dir));
      const nextZoom = ZOOM_STEPS[nextIdx];
      if (nextZoom === this.data.zoom) return;
      haptics.tap();
      const g = this._graph;
      const stageWidth = g ? Math.max(320, Math.ceil(g.width * nextZoom)) : this.data.stageWidth;
      const stageHeight = g ? Math.max(180, Math.ceil(g.height * nextZoom)) : this.data.stageHeight;
      this.setData({ zoom: nextZoom, zoomPct: Math.round(nextZoom * 100), stageWidth, stageHeight }, () => {
        this.paint();
        this.centerOnFocus();
      });
    },
    centerOnFocus() {
      if (this.data.view !== 'tree' || !this._graph || !this._graph.nodes.length) return;
      const g = this._graph;
      const target = (g.focusId && g.byId.get(g.focusId)) || g.nodes[0];
      if (!target || target.x === undefined) return;
      wx.createSelectorQuery()
        .in(this)
        .select('#tree-scroll')
        .boundingClientRect((rect) => {
          if (!rect) return;
          const zoom = this.data.zoom || 1;
          const scrollX = Math.max(0, Math.round(target.x * zoom - rect.width / 2));
          const scrollY = Math.max(0, Math.round(target.y * zoom - rect.height / 2));
          this._offset = { x: scrollX, y: scrollY };
          this.setData({ scrollX, scrollY }, () => this.paint());
        })
        .exec();
    },
    toggleExpandAll() {
      haptics.tap();
      this.setData({ expandAll: !this.data.expandAll });
      this.render(true);
    },
    setFocusPerson() {
      if (!this.data.selectedId) return;
      haptics.tap();
      this.setData({ focusId: this.data.selectedId, selectedId: '', editing: false });
      this.render(true);
    },
    resetFocus() {
      haptics.tap();
      this.setData({ focusId: '' });
      this.render(true);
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
      this.loadPartnerLinks().then(() => this.render(true));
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
          generation: typeof p.level === 'number' ? p.level + 1 : 0,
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
        this.render(false);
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
      if (!ctx || !b || this.data.view !== 'tree' || !this.data.useCanvas || !this._graph) return;
      const g = this._graph;
      const zoom = this.data.zoom || 1;
      const { x, y } = this._offset || { x: 0, y: 0 };
      ctx.clearRect(0, 0, b.width, b.height);
      ctx.save();
      ctx.translate(-x, -y);
      ctx.scale(zoom, zoom);

      // 1. Generation guides
      ctx.lineWidth = 1;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const guide of g.guides || []) {
        ctx.save();
        ctx.strokeStyle = '#dde1e6';
        ctx.setLineDash([4, 5]);
        ctx.beginPath();
        ctx.moveTo(64, guide.y);
        ctx.lineTo(g.width - 12, guide.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#e1e5ea';
        this.roundRect(ctx, 8, guide.y - 11, 52, 22, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#575f69';
        ctx.font = '11px sans-serif';
        ctx.fillText(guide.label, 34, guide.y);
        ctx.restore();
      }

      // 2. Interval-colored orthogonal bus tracks & spouse bars
      ctx.lineWidth = 2;
      for (const line of g.lines) {
        ctx.strokeStyle = line.color || b.borderTopColor;
        ctx.setLineDash(line.styleType === 'dotted' ? [2, 3] : line.styleType === 'dashed' ? [5, 4] : []);
        ctx.beginPath();
        ctx.moveTo(line.x1, line.y1);
        ctx.lineTo(line.x2, line.y2);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // 3. Union diamond markers
      for (const u of g.unions || []) {
        ctx.save();
        ctx.fillStyle = u.isMarried ? '#252b32' : '#575f69';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(u.x, u.y - 5);
        ctx.lineTo(u.x + 5, u.y);
        ctx.lineTo(u.x, u.y + 5);
        ctx.lineTo(u.x - 5, u.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // 4. Relation labels
      for (const label of g.labels) {
        ctx.font = '11px sans-serif';
        const labelWidth = ctx.measureText(label.text).width + 10;
        ctx.fillStyle = b.backgroundColor;
        ctx.fillRect(label.x - labelWidth / 2, label.y - 9, labelWidth, 18);
        ctx.fillStyle = '#575f69';
        ctx.fillText(label.text, label.x, label.y);
      }

      // 5. Card-style person nodes (Plan A adapted to light editorial style)
      const catColor = {
        direct: '#252b32',
        collateral: '#426653',
        spouse: '#8c4b47',
        inlaw: '#785321',
        self: '#252b32',
        other: '#8a9097'
      };
      const halfW = NODE_W / 2;
      const halfH = NODE_H / 2;
      const vx0 = x / zoom - halfW - 12;
      const vx1 = (x + b.width) / zoom + halfW + 12;
      const vy0 = y / zoom - halfH - 12;
      const vy1 = (y + b.height) / zoom + halfH + 12;

      for (const p of g.nodes) {
        if (p.x < vx0 || p.x > vx1 || p.y < vy0 || p.y > vy1) continue;
        const accent = p.isConflict ? '#a33c37' : catColor[p.kinCategory] || '#c5cbd2';
        const x0 = p.x - halfW;
        const y0 = p.y - halfH;

        ctx.save();
        ctx.fillStyle = p.deceased ? '#f2f3f5' : '#ffffff';
        ctx.strokeStyle = p.placeholder ? '#c5cbd2' : accent;
        ctx.lineWidth = p.isFocus || p.isConflict ? 2 : 1.25;
        if (p.placeholder) ctx.setLineDash([4, 3]);
        this.roundRect(ctx, x0, y0, NODE_W, NODE_H, 12);
        ctx.fill();
        ctx.stroke();
        ctx.setLineDash([]);

        // Top accent strip
        ctx.fillStyle = accent;
        ctx.globalAlpha = p.placeholder ? 0.35 : 0.9;
        this.roundRect(ctx, x0 + 14, y0, NODE_W - 28, 3, 1.5);
        ctx.fill();
        ctx.globalAlpha = 1;

        // Small circular avatar / initial + Name row
        if (p.avatar && !this._avatars.has(p.avatar)) {
          const image = this._canvasNode.createImage();
          const cache = this._avatars;
          cache.set(p.avatar, null);
          image.onload = () => {
            cache.set(p.avatar, image);
            if (this._avatars === cache) this.paint();
          };
          image.src = p.avatar;
        }
        const avatar = p.avatar ? this._avatars.get(p.avatar) : null;
        const avatarCx = x0 + 18;
        const avatarCy = y0 + 23;
        ctx.save();
        ctx.beginPath();
        ctx.arc(avatarCx, avatarCy, 10, 0, Math.PI * 2);
        if (avatar) {
          ctx.clip();
          ctx.globalAlpha = p.deceased ? 0.6 : 1;
          ctx.drawImage(avatar, avatarCx - 10, avatarCy - 10, 20, 20);
        } else {
          ctx.fillStyle = '#e9edf2';
          ctx.fill();
          ctx.fillStyle = p.deceased ? '#626a73' : '#262b31';
          ctx.font = '600 10px sans-serif';
          ctx.fillText(p.initial || '', avatarCx, avatarCy);
        }
        ctx.restore();

        // Name
        ctx.fillStyle = p.deceased ? '#626a73' : '#262b31';
        ctx.font = '600 13px sans-serif';
        ctx.textAlign = 'left';
        const title = p.name + (p.deceased ? '·故' : '');
        ctx.fillText(title.length > 5 ? title.slice(0, 4) + '…' : title, x0 + 32, y0 + 23, NODE_W - 38);
        ctx.textAlign = 'center';

        // Kinship badge
        const badgeText = p.isFocus ? (p.isSelf ? '本人' : '当前视角') : p.kin || p.familyTag || '';
        if (badgeText) {
          ctx.fillStyle = p.isFocus ? '#252b32' : '#f2f4f7';
          this.roundRect(ctx, x0 + 8, y0 + 40, NODE_W - 16, 20, 6);
          ctx.fill();
          ctx.fillStyle = p.isFocus ? '#ffffff' : accent;
          ctx.font = '11px sans-serif';
          ctx.fillText(badgeText.length > 7 ? badgeText.slice(0, 6) + '…' : badgeText, p.x, y0 + 50, NODE_W - 20);
        }
        ctx.restore();
      }
      ctx.restore();
    },
    roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    },
    canvasTap(e) {
      if (!this.data.useCanvas || !this._graph) return;
      const t = e.changedTouches && e.changedTouches[0];
      if (!t) return;
      wx.createSelectorQuery()
        .in(this)
        .select('#tree-scroll')
        .boundingClientRect((r) => {
          if (!r) return;
          const offset = this._offset || { x: 0, y: 0 };
          const zoom = this.data.zoom || 1;
          const x = (t.clientX - r.left + offset.x) / zoom;
          const y = (t.clientY - r.top + offset.y) / zoom;
          const p = this._graph.nodes.find(
            (n) => Math.abs(n.x - x) <= NODE_W / 2 + 4 && Math.abs(n.y - y) <= NODE_H / 2 + 4
          );
          if (p) this.showPerson(p.id);
        })
        .exec();
    }
  })
);
