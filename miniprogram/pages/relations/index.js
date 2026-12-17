const { readablePage } = require('../../services/reading');
const { openPage } = require('../../utils/navigation');
const { modal } = require('../../utils/page');
const { options, kinds, kindValues } = require('../../services/relationshipOptions');
const { graph, NODE_W, NODE_H } = require('../../services/relationshipGraph');
const { THEME } = require('../../services/theme');
const account = require('../../services/account');
const cloud = require('../../services/cloudClient');
const haptics = require('../../utils/haptics');

const ZOOM_STEPS = [0.65, 0.8, 0.92, 1, 1.15, 1.3];

function touchDistance(touches) {
  if (!touches || touches.length < 2) return 0;
  const dx = touches[0].clientX - touches[1].clientX;
  const dy = touches[0].clientY - touches[1].clientY;
  return Math.sqrt(dx * dx + dy * dy);
}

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
      familyName: '家族',
      focusId: '',
      focusName: '',
      focusIsSelf: true,
      kinCounts: { direct: 0, collateral: 0, spouse: 0, inlaw: 0 },
      expandAll: false,
      expandedIds: [],
      hiddenBranchCount: 0,
      partnerLinks: [],
      activePartnerLinkId: '',
      partnerTreeMeta: null,
      partnerAxis: null,
      conflicts: [],
      zoom: 1,
      zoomPct: 100,
      stageWidth: 340,
      stageHeight: 220,
      scrollX: 0,
      scrollY: 0,
      guides: [],
      unions: [],
      exceptionLabels: [],
      memberFilter: 'all',
      memberFilters: [],
      directorySections: [],
      showLegend: false,
      showFamilyMenu: false,
      showManageMenu: false,
      showQuickMenu: false,
      managingEdges: false,
      selectedId: '',
      busy: false,
      error: ''
    },
    onLoad(q) {
      const initialView = q && (q.view === 'list' || q.tab === 'members') ? 'list' : 'tree';
      this.setData({
        familyId: (q && q.familyId) || '',
        activePartnerLinkId: (q && q.partnerLinkId) || '',
        view: initialView
      });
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
          shortTitle: data.familyA.name.slice(0, 4) + '↔' + data.familyB.name.slice(0, 4),
          sharedChildrenCount: (data.sharedChildPairs || []).length
        }
      });
    },
    buildDirectory(fullGraph, ownFamily, filterKey) {
      const ownIds = new Set((ownFamily.people || []).map((p) => p.id));
      const allReal = [];
      for (const g of fullGraph.groups || []) {
        for (const p of g.people) {
          if (p.placeholder) continue;
          allReal.push({
            ...p,
            groupKey: 'gen_' + g.level,
            groupTitle: g.relativeLabel || g.label,
            inOwnFamily: ownIds.has(p.id),
            metaRight:
              p.permission === 'none' && ownIds.has(p.id)
                ? '已在族谱中'
                : p.nodeCount > 0
                  ? p.nodeCount + ' 篇故事'
                  : p.occupation || '故事待记录'
          });
        }
      }
      for (const p of fullGraph.unlinked || []) {
        allReal.push({
          ...p,
          groupKey: 'unlinked',
          groupTitle: '待接入族谱',
          inOwnFamily: ownIds.has(p.id),
          metaRight:
            p.permission === 'none' && ownIds.has(p.id)
              ? '尚未连接亲属关系'
              : p.nodeCount > 0
                ? p.nodeCount + ' 篇故事 · 待连关系'
                : '尚未连接亲属关系'
        });
      }

      const counts = {
        all: allReal.length,
        direct: allReal.filter((p) => p.kinCategory === 'direct' || p.kinCategory === 'self' || p.kinCategory === 'spouse').length,
        stories: allReal.filter((p) => p.nodeCount > 0).length,
        memorial: allReal.filter((p) => p.deceased).length,
        unclaimed: allReal.filter((p) => p.inOwnFamily && !p.claimed && !p.deceased).length
      };
      const memberFilters = [
        { key: 'all', label: '全部', count: counts.all },
        { key: 'direct', label: '核心直系', count: counts.direct },
        ...(counts.stories ? [{ key: 'stories', label: '有故事', count: counts.stories }] : []),
        ...(counts.memorial ? [{ key: 'memorial', label: '追思', count: counts.memorial }] : []),
        ...(counts.unclaimed ? [{ key: 'unclaimed', label: '代建', count: counts.unclaimed }] : [])
      ];

      const effectiveKey = memberFilters.some((f) => f.key === filterKey) ? filterKey : 'all';
      const filtered = allReal.filter((p) => {
        if (effectiveKey === 'direct') return p.kinCategory === 'direct' || p.kinCategory === 'self' || p.kinCategory === 'spouse';
        if (effectiveKey === 'stories') return p.nodeCount > 0;
        if (effectiveKey === 'memorial') return p.deceased;
        if (effectiveKey === 'unclaimed') return p.inOwnFamily && !p.claimed && !p.deceased;
        return true;
      });

      const sectionMap = new Map();
      for (const p of filtered) {
        if (!sectionMap.has(p.groupKey)) {
          sectionMap.set(p.groupKey, { key: p.groupKey, title: p.groupTitle, people: [] });
        }
        sectionMap.get(p.groupKey).people.push(p);
      }
      return {
        memberFilter: effectiveKey,
        memberFilters,
        directorySections: [...sectionMap.values()]
      };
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

      // Full graph powers the Member Directory so nobody is hidden in directory view
      const fullGraph = graph(sourceFamily, {
        focusId: this.data.focusId || undefined,
        focusOnly: false
      });
      // Tree graph applies core-first focus + per-branch local expansion unless expandAll is active
      const autoFull = sourceFamily.people.length <= 7 || this.data.expandAll || !!this.data.activePartnerLinkId;
      const g = autoFull
        ? fullGraph
        : graph(sourceFamily, {
            focusId: this.data.focusId || undefined,
            focusOnly: true,
            expandedIds: this.data.expandedIds
          });

      this._graph = g;
      this._fullGraph = fullGraph;
      const all = fullGraph.byId;
      const focusNode = g.focusId ? all.get(g.focusId) : null;
      const other = (fullGraph.otherRelations || [])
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
      const stageWidth = Math.max(360, Math.ceil(g.width * zoom));
      const stageHeight = Math.max(260, Math.ceil(g.height * zoom));
      const useCanvas = g.nodes.length > 60;
      const lines = useCanvas
        ? []
        : g.lines.map((l) => ({
            ...l,
            inlineStyle: this.lineStyle(l)
          }));

      const dir = this.buildDirectory(fullGraph, f, this.data.memberFilter);

      this.setData(
        {
          families: session.families,
          familyId: f.id,
          familyName: f.name,
          hasServerTree: Array.isArray(f.edges),
          unlinked: fullGraph.unlinked,
          canEdit: !this.data.activePartnerLinkId && (f.adminId ? f.adminId === session.user.id : f.role === 'owner'),
          focusId: g.focusId || '',
          focusName: focusNode ? focusNode.name : '',
          focusIsSelf: !focusNode || !!focusNode.isSelf,
          kinCounts: g.kinCounts || { direct: 0, collateral: 0, spouse: 0, inlaw: 0 },
          hiddenBranchCount: g.hiddenBranchCount || 0,
          partnerAxis: g.partnerAxis || null,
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
          exceptionLabels: useCanvas ? [] : g.exceptionLabels || [],
          groups: g.groups,
          other,
          memberFilter: dir.memberFilter,
          memberFilters: dir.memberFilters,
          directorySections: dir.directorySections,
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
      const thick = l.thickness || 2;
      if (l.orientation === 'h') return pos + 'background:transparent;border-top:' + thick + 'px ' + style + ' ' + l.color + ';';
      return pos + 'background:transparent;border-left:' + thick + 'px ' + style + ' ' + l.color + ';';
    },
    // Pinch-to-zoom on full-bleed tree canvas
    onStageTouchStart(e) {
      if (e.touches && e.touches.length === 2) {
        this._pinchStartDist = touchDistance(e.touches);
        this._pinchStartZoom = this.data.zoom || 1;
      } else {
        this._pinchStartDist = 0;
      }
    },
    onStageTouchMove(e) {
      if (!this._pinchStartDist || !e.touches || e.touches.length < 2) return;
      const dist = touchDistance(e.touches);
      if (dist <= 0) return;
      const raw = this._pinchStartZoom * (dist / this._pinchStartDist);
      const nextZoom = Math.max(0.6, Math.min(1.45, Math.round(raw * 20) / 20));
      if (Math.abs(nextZoom - this.data.zoom) < 0.04) return;
      const g = this._graph;
      const stageWidth = g ? Math.max(360, Math.ceil(g.width * nextZoom)) : this.data.stageWidth;
      const stageHeight = g ? Math.max(260, Math.ceil(g.height * nextZoom)) : this.data.stageHeight;
      this.setData({ zoom: nextZoom, zoomPct: Math.round(nextZoom * 100), stageWidth, stageHeight }, () => this.paint());
    },
    onStageTouchEnd() {
      this._pinchStartDist = 0;
    },
    zoomStep(e) {
      const dir = Number(e.currentTarget.dataset.dir || 0);
      const idx = ZOOM_STEPS.findIndex((z) => z >= this.data.zoom - 0.02);
      const curIdx = idx >= 0 ? idx : 3;
      const nextIdx = Math.max(0, Math.min(ZOOM_STEPS.length - 1, curIdx + dir));
      const nextZoom = ZOOM_STEPS[nextIdx];
      if (Math.abs(nextZoom - this.data.zoom) < 0.01) return;
      haptics.tap();
      const g = this._graph;
      const stageWidth = g ? Math.max(360, Math.ceil(g.width * nextZoom)) : this.data.stageWidth;
      const stageHeight = g ? Math.max(260, Math.ceil(g.height * nextZoom)) : this.data.stageHeight;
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
    expandNode(e) {
      const id = e.currentTarget.dataset.id;
      if (!id) return;
      haptics.tap();
      const next = [...new Set([...(this.data.expandedIds || []), id])];
      this.setData({ expandedIds: next });
      this.render(false);
    },
    toggleExpandAll() {
      haptics.tap();
      const nextExpand = !this.data.expandAll;
      this.setData({ expandAll: nextExpand, expandedIds: nextExpand ? this.data.expandedIds : [] });
      this.render(true);
    },
    setFocusPerson() {
      if (!this.data.selectedId) return;
      haptics.tap();
      this.setData({ focusId: this.data.selectedId, expandedIds: [], selectedId: '', editing: false, managingEdges: false });
      this.render(true);
    },
    resetFocus() {
      haptics.tap();
      this.setData({ focusId: '', expandedIds: [] });
      this.render(true);
    },
    setView(e) {
      const next = e.currentTarget.dataset.view;
      if (!next || next === this.data.view) return;
      haptics.tap();
      this._offset = { x: 0, y: 0 };
      this.setData({ view: next, scrollX: 0, scrollY: 0 }, () => {
        if (next === 'tree') {
          this.initCanvas();
          this.centerOnFocus();
        }
      });
    },
    toggleView() {
      this.setView({ currentTarget: { dataset: { view: this.data.view === 'tree' ? 'list' : 'tree' } } });
    },
    setMemberFilter(e) {
      const key = e.currentTarget.dataset.key || 'all';
      if (key === this.data.memberFilter) return;
      haptics.tap();
      const dir = this.buildDirectory(this._fullGraph, this._family, key);
      this.setData(dir);
    },
    jumpUnlinked() {
      haptics.tap();
      this.setData({ view: 'list', memberFilter: 'all' });
    },
    scrollToUnlinked() {
      if (this.data.unlinked && this.data.unlinked.length) {
        this.showPerson(this.data.unlinked[0].id);
      }
    },
    toggleLegend() {
      haptics.tap();
      this.setData({ showLegend: !this.data.showLegend });
    },
    openFamilyMenu() {
      haptics.tap();
      this.setData({ showFamilyMenu: true });
    },
    closeFamilyMenu() {
      this.setData({ showFamilyMenu: false });
    },
    pickFamily(e) {
      const fid = e.currentTarget.dataset.id;
      this.setData({ showFamilyMenu: false });
      if (!fid || (fid === this.data.familyId && !this.data.activePartnerLinkId)) return;
      haptics.tap();
      this._offset = { x: 0, y: 0 };
      this._partnerTree = null;
      this.setData({
        familyId: fid,
        activePartnerLinkId: '',
        partnerTreeMeta: null,
        focusId: '',
        expandedIds: [],
        selectedId: '',
        editing: false,
        scrollX: 0,
        scrollY: 0
      });
      this.loadPartnerLinks().then(() => this.render(true));
    },
    async switchPartnerLink(e) {
      const linkId = e.currentTarget.dataset.id || '';
      haptics.tap();
      this.setData({ showFamilyMenu: false });
      if (!linkId) {
        this._partnerTree = null;
        this.setData({ activePartnerLinkId: '', partnerTreeMeta: null, selectedId: '', focusId: '', expandedIds: [] });
        this.render(true);
        return;
      }
      this.setData({ busy: true, error: '' });
      try {
        await this.fetchPartnerTree(this.data.familyId, linkId);
        this.setData({ activePartnerLinkId: linkId, selectedId: '', focusId: '', expandAll: true, view: 'tree' });
        this.render(true);
      } catch (err) {
        this.setData({ error: err.message });
      } finally {
        this.setData({ busy: false });
      }
    },
    openManageMenu() {
      haptics.tap();
      this.setData({ showManageMenu: true });
    },
    closeManageMenu() {
      this.setData({ showManageMenu: false });
    },
    openFamilyHall() {
      this.setData({ showManageMenu: false });
      openPage(this, { url: '/pages/family-hall/index?familyId=' + this.data.familyId });
    },
    openCollaboration() {
      this.setData({ showManageMenu: false });
      openPage(this, { url: '/pages/collaboration/index?familyId=' + this.data.familyId });
    },
    openPartnerManage() {
      this.setData({ showManageMenu: false, showFamilyMenu: false });
      openPage(this, { url: '/pages/family-manage/index?familyId=' + this.data.familyId });
    },
    openJoinFamily() {
      this.setData({ showManageMenu: false, showFamilyMenu: false });
      openPage(this, { url: '/pages/family-join/index' });
    },
    select(e) {
      this.showPerson(e.currentTarget.dataset.id);
    },
    showPerson(id) {
      const g = this._fullGraph || this._graph;
      const p = g && g.byId.get(id);
      if (!p) {
        this.close();
        return;
      }
      const member = this._family.people.find((n) => n.id === id) || { permission: 'none' };
      const nearby = (g.neighbors.get(id) || [])
        .map((n) => {
          const np = g.byId.get(n.id);
          if (!np) return null;
          return {
            id: n.edge.id,
            personId: np.id,
            name: np.name,
            initial: np.initial || np.name.slice(0, 1),
            role: n.step === 0 ? '配偶' : n.step === 1 ? '子女' : '父母',
            kind: { adoptive: '收养', step: '继亲' }[n.edge.kind] || ''
          };
        })
        .filter(Boolean);
      const cat = g.kinshipCategory(id);
      const kin = g.kinship(id);
      const isFocus = id === (this._graph && this._graph.focusId);
      const displayKin = isFocus ? (p.isSelf ? '本人' : '当前视角') : p.customKinship || kin || (p.placeholder ? '待补' : '');
      const span = p.deceased
        ? [p.birthDate || p.birthYear || '', p.deathDate || ''].filter(Boolean).join(' — ')
        : p.birthYear
          ? p.birthYear + '年生'
          : '';
      const subtitle = [span, p.birthPlace, p.occupation].filter(Boolean).join(' · ');
      const guide = typeof p.level === 'number' ? (g.guides || []).find((row) => row.level === p.level) : null;
      this.setData({
        selectedId: id,
        selected: {
          ...p,
          isFocus,
          kin,
          displayKin,
          kinCategory: cat.code,
          kinCategoryLabel: cat.label,
          relativeGeneration: guide ? guide.relativeLabel : '',
          subtitle,
          permission: member.permission,
          nodeCount: Number(member.nodeCount || p.nodeCount || 0),
          claimed: !!member.claimed,
          inOwnFamily: this._family.people.some((n) => n.id === id),
          canInvite: !p.deceased && member.canInvite
        },
        nearby,
        editing: false,
        managingEdges: false,
        error: ''
      });
    },
    close() {
      this.setData({ selectedId: '', editing: false, managingEdges: false });
    },
    cancelEdit() {
      this.setData({ editing: false, error: '' });
    },
    toggleManageEdges() {
      this.setData({ managingEdges: !this.data.managingEdges });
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
      if (action === 'relation') {
        if (!this.data.canEdit) {
          this.setData({ error: '只有家庭管理员可以添加家人关系' });
          return;
        }
        openPage(this, { url: '/pages/profile/index?create=1&familyId=' + this.data.familyId });
      } else if (action === 'invite') {
        openPage(this, { url: '/pages/collaboration/index?familyId=' + this.data.familyId });
      } else if (action === 'partner') {
        openPage(this, { url: '/pages/family-manage/index?familyId=' + this.data.familyId });
      } else if (action === 'hall') {
        openPage(this, { url: '/pages/family-hall/index?familyId=' + this.data.familyId });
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
        else if (page === 'life') wx.reLaunch({ url: '/pages/life/index' });
        else if (page === 'memorials') openPage(this, { url: '/pages/memorials/index?personId=' + encodeURIComponent(this.data.selectedId) });
        else openPage(this, { url: '/pages/profile/index' });
      } catch (err) {
        this.setData({ error: err.message });
      } finally {
        this.setData({ busy: false });
      }
    },
    edit(e) {
      const otherKey = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.other;
      const r = otherKey && (this._fullGraph.otherRelations || []).find((row) => row.id === otherKey);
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
          size: true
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
      const T = THEME.tree;
      const zoom = this.data.zoom || 1;
      const { x, y } = this._offset || { x: 0, y: 0 };
      ctx.clearRect(0, 0, b.width, b.height);
      ctx.save();
      ctx.translate(-x, -y);
      ctx.scale(zoom, zoom);

      // 0. Partner bilateral wing background
      if (g.partnerAxis && g.partnerAxis.hasSplit) {
        ctx.fillStyle = T.partnerLeftBg;
        ctx.fillRect(0, 0, g.partnerAxis.axisX, g.height);
        ctx.fillStyle = T.partnerRightBg;
        ctx.fillRect(g.partnerAxis.axisX, 0, g.width - g.partnerAxis.axisX, g.height);
        ctx.save();
        ctx.strokeStyle = T.partnerAxis;
        ctx.setLineDash([5, 5]);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(g.partnerAxis.axisX, 0);
        ctx.lineTo(g.partnerAxis.axisX, g.height);
        ctx.stroke();
        ctx.restore();
      }

      // 1. Relative generation guides
      ctx.lineWidth = 1;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const guide of g.guides || []) {
        ctx.save();
        ctx.strokeStyle = T.guideLine;
        ctx.beginPath();
        ctx.moveTo(64, guide.y);
        ctx.lineTo(g.width - 16, guide.y);
        ctx.stroke();
        ctx.fillStyle = T.guideBg;
        ctx.strokeStyle = THEME.line;
        this.roundRect(ctx, 10, guide.y - 11, 48, 22, 11);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = T.guideText;
        ctx.font = '11px sans-serif';
        ctx.fillText(guide.relativeLabel || guide.label, 34, guide.y);
        ctx.restore();
      }

      // 2. Orthogonal bus tracks (neutral background first, then focus highlight)
      for (const pass of [false, true]) {
        for (const line of g.lines) {
          if (!!line.isFocusLine !== pass) continue;
          ctx.lineWidth = line.thickness || (pass ? 2.2 : 1.5);
          ctx.strokeStyle = line.color || T.lineDefault;
          ctx.setLineDash(line.styleType === 'dotted' ? [2, 3] : line.styleType === 'dashed' ? [5, 4] : []);
          ctx.beginPath();
          ctx.moveTo(line.x1, line.y1);
          ctx.lineTo(line.x2, line.y2);
          ctx.stroke();
        }
      }
      ctx.setLineDash([]);

      // 3. Minimal union dots
      for (const u of g.unions || []) {
        ctx.save();
        ctx.fillStyle = u.isFocusUnion ? T.unionMarried : u.isMarried ? T.spouse : T.unionDefault;
        ctx.strokeStyle = THEME.bg;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(u.x, u.y, u.isFocusUnion ? 4.5 : 3.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // 4. Exception-only edge labels
      for (const label of g.exceptionLabels || []) {
        ctx.font = '11px sans-serif';
        const labelWidth = ctx.measureText(label.text).width + 12;
        ctx.fillStyle = THEME.bg;
        this.roundRect(ctx, label.x - labelWidth / 2, label.y - 9, labelWidth, 18, 9);
        ctx.fill();
        ctx.strokeStyle = '#eadcc5';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = THEME.warning;
        ctx.fillText(label.text, label.x, label.y);
      }

      // 5. Gallery Person Cards (Theme C warm slate palette, warm memorial tone)
      const catColor = {
        direct: T.direct,
        collateral: T.collateral,
        spouse: T.spouse,
        inlaw: T.inlaw,
        self: T.direct,
        other: T.other
      };
      const halfW = NODE_W / 2;
      const halfH = NODE_H / 2;
      const vx0 = x / zoom - halfW - 14;
      const vx1 = (x + b.width) / zoom + halfW + 14;
      const vy0 = y / zoom - halfH - 14;
      const vy1 = (y + b.height) / zoom + halfH + 14;

      for (const p of g.nodes) {
        if (p.x < vx0 || p.x > vx1 || p.y < vy0 || p.y > vy1) continue;
        const accent = p.isConflict ? THEME.danger : catColor[p.kinCategory] || THEME.strongLine;
        const x0 = p.x - halfW;
        const y0 = p.y - halfH;

        ctx.save();
        ctx.fillStyle = p.deceased ? T.memorialBg : p.isFocus ? '#f9fcff' : THEME.surface;
        ctx.strokeStyle = p.isConflict
          ? THEME.danger
          : p.isFocus
            ? THEME.accent
            : p.deceased
              ? T.memorialBorder
              : p.placeholder
                ? THEME.strongLine
                : THEME.line;
        ctx.lineWidth = p.isFocus || p.isConflict ? 1.8 : 1;
        if (p.placeholder) ctx.setLineDash([4, 3]);
        this.roundRect(ctx, x0, y0, NODE_W, NODE_H, 14);
        ctx.fill();
        ctx.stroke();
        ctx.setLineDash([]);

        // Subtle left accent strip
        ctx.fillStyle = accent;
        ctx.globalAlpha = p.placeholder ? 0.35 : 0.9;
        this.roundRect(ctx, x0, y0 + 10, 3.5, NODE_H - 20, 2);
        ctx.fill();
        ctx.globalAlpha = 1;

        // Warm circular avatar / initial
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
        const avatarCx = x0 + 26;
        const avatarCy = p.y;
        ctx.save();
        ctx.beginPath();
        ctx.arc(avatarCx, avatarCy, 16, 0, Math.PI * 2);
        if (avatar) {
          ctx.clip();
          ctx.drawImage(avatar, avatarCx - 16, avatarCy - 16, 32, 32);
        } else {
          ctx.fillStyle = p.deceased ? '#eadfcd' : THEME.avatarBg;
          ctx.fill();
          ctx.fillStyle = p.deceased ? T.memorialInk : THEME.avatarInk;
          ctx.font = '600 13px sans-serif';
          ctx.fillText(p.initial || '', avatarCx, avatarCy);
        }
        ctx.restore();

        // Name + subline
        ctx.textAlign = 'left';
        ctx.fillStyle = THEME.ink;
        ctx.font = '600 13px sans-serif';
        const title = p.name.length > 5 ? p.name.slice(0, 4) + '…' : p.name;
        ctx.fillText(title, x0 + 48, p.y - 8, NODE_W - 56);

        ctx.fillStyle = p.isFocus ? THEME.accent : accent;
        ctx.font = '11px sans-serif';
        const sub = p.metaSub || p.displayKin || '';
        ctx.fillText(sub.length > 7 ? sub.slice(0, 6) + '…' : sub, x0 + 48, p.y + 11, NODE_W - 56);
        ctx.textAlign = 'center';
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
