const { readablePage } = require('../../services/reading');
const { openPage } = require('../../utils/navigation');
const account = require('../../services/account');
const cloud = require('../../services/cloudClient');
const { modal } = require('../../utils/page');
Page(
  readablePage({
    data: {
      busy: false,
      error: '',
      management: null,
      merge: null,
      mergePreview: null,
      matches: [],
      users: [],
      people: [],
      bindOptions: [],
      labels: ['父亲', '母亲', '配偶', '儿子', '女儿', '兄弟姐妹'],
      adminOptions: ['发起家庭的管理员', '接受家庭的管理员'],
      adminIndex: 0,
      transferIndex: 0,
      // Partner network linking
      partnerLinks: [],
      partnerPersonIndex: 0,
      partnerCode: '',
      partnerHint: '',
      respondPersonIndex: 0,
      // Quiet family collaboration audit trail (no red dots)
      auditLogs: [],
      openPanel: ''
    },
    togglePanel(e) {
      const p = e.currentTarget.dataset.panel;
      this.setData({ openPanel: this.data.openPanel === p ? '' : p });
    },
    onLoad(q) {
      this.familyId = q.familyId;
      this.invite = q.invite || '';
    },
    onShow() {
      this.active = true;
      this.load();
    },
    onHide() {
      this.active = false;
    },
    onUnload() {
      this.active = false;
    },
    async load() {
      try {
        const session = await account.refresh();
        if (!session) {
          wx.reLaunch({ url: '/pages/login/index' });
          return;
        }
        const f = session.families.find((x) => x.id === this.familyId);
        if (!f) throw Error('请重新选择家庭');
        const [m, pl, auditRes] = await Promise.all([
          cloud.call('familyManagement', { familyId: f.id }),
          cloud.call('listPartnerLinks', { familyId: f.id }).catch(() => ({ links: [] })),
          cloud.call('auditLogs', { scope: 'family', familyId: f.id, limit: 40 }).catch(() => ({ logs: [] }))
        ]);
        const users = m.users.filter((u) => u.id !== session.user.id),
          options = [{ id: '', name: '新建人物' }, ...f.people.filter((p) => !p.claimed && !p.deceased)];
        const fmt = (ts) => new Date(ts + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
        const partnerLinks = (pl.links || []).map((l) => {
          const mapA = new Map((l.peopleA || []).map((p) => [p.id, p.name]));
          const mapB = new Map((l.peopleB || []).map((p) => [p.id, p.name]));
          return {
            ...l,
            pickA: 0,
            pickB: 0,
            sharedChildViews: (l.sharedChildPairs || []).map((pair) => ({
              ...pair,
              nameA: mapA.get(pair.childAId) || '甲方子女',
              nameB: mapB.get(pair.childBId) || '乙方子女'
            }))
          };
        });
        const defaultOpen =
          this.data.openPanel ||
          (m.requests && m.requests.length
            ? 'requests'
            : this.invite || m.mergeId
              ? 'merge'
              : partnerLinks.some((l) => l.canRespond)
                ? 'partner'
                : '');
        this.setData({
          family: f,
          management: m,
          users,
          people: f.people,
          bindOptions: options,
          ownerPerson: (f.people.find((p) => p.permission === 'owner') || {}).id || '',
          userId: session.user.id,
          requests: m.requests.map((r) => ({ ...r, binding: 0, target: 0, label: 0 })),
          expires: m.expiresAt ? new Date(m.expiresAt).toLocaleDateString() : '',
          qr: '',
          merge: null,
          mergePreview: null,
          matches: [],
          partnerLinks,
          auditLogs: (auditRes.logs || []).map((row) => ({ ...row, when: fmt(row.createdAt) })),
          openPanel: defaultOpen,
          invite: !!this.invite,
          error: ''
        });
        if (m.mergeId) await this.mergeStatus(m.mergeId);
      } catch (e) {
        this.setData({ error: e.message });
      }
    },
    async mergeStatus(id) {
      let j;
      try {
        j = await cloud.call('mergeDetail', { id });
      } catch (e) {
        if (e.code === 'FORBIDDEN') return;
        throw e;
      }
      const labels = {
        pending: '等待双方确认',
        approved: '准备合并',
        pairing: '核对人物',
        migrating: '合并中',
        done: '已合并',
        reverting: '正在撤销',
        reverted: '已撤销',
        declined: '已拒绝'
      };
      const options = [
        { id: '', name: '保留为不同人物' },
        ...(j.left || []).map((p) => ({ ...p, name: p.name + (p.year ? ' · ' + p.year : '') }))
      ];
      this.setData({
        merge: { ...j, label: labels[j.status] },
        mergePreview: j.preview || null,
        matchOptions: options,
        matches: (j.right || []).map((p) => ({
          ...p,
          matchReasonText: Array.isArray(p.matchReasons) ? p.matchReasons.join(' · ') : '',
          choice: Math.max(
            0,
            options.findIndex((k) => k.id === p.recommended)
          )
        }))
      });
    },
    async refreshMergePreview() {
      const j = this.data.merge;
      if (!j || j.status !== 'pairing') return;
      const pairs = this.data.matches
        .filter((m) => m.choice)
        .map((m) => ({ a: this.data.matchOptions[m.choice].id, b: m.id }));
      try {
        const preview = await cloud.call('previewMergeImpact', { id: j.id, pairs });
        if (this.active) this.setData({ mergePreview: preview });
      } catch (e) {
        if (this.active) this.setData({ error: e.message });
      }
    },
    async run(work) {
      if (this.data.busy) return;
      this.setData({ busy: true, error: '' });
      try {
        await work();
      } catch (e) {
        this.setData({ error: e.message || '操作失败，请重试' });
      } finally {
        this.setData({ busy: false });
      }
    },
    action(name, data) {
      return cloud.call(name, { familyId: this.familyId, ...data });
    },
    input(e) {
      this.setData({ [e.currentTarget.dataset.field]: e.detail.value });
    },
    code(e) {
      return this.run(async () => {
        const close = e.currentTarget.dataset.mode === 'close';
        if (
          this.data.management.code &&
          !(
            await modal({
              title: close ? '关闭家庭码？' : '重置家庭码？',
              content: '原家庭码和二维码将失效。'
            })
          ).confirm
        )
          return;
        await this.action('changeCode', { close });
        await this.load();
      });
    },
    qr() {
      return this.run(async () => {
        const r = await this.action('familyQR', {
          envVersion: wx.getAccountInfoSync().miniProgram.envVersion
        });
        this.setData({ qr: r.image });
      });
    },
    pick(e) {
      this.setData({ [e.currentTarget.dataset.key]: Number(e.detail.value) });
    },
    requestPick(e) {
      const { index, key } = e.currentTarget.dataset;
      this.setData({ ['requests[' + index + '].' + key]: Number(e.detail.value) });
    },
    review(e) {
      return this.run(async () => {
        const r = this.data.requests[e.currentTarget.dataset.index],
          approve = e.currentTarget.dataset.mode === 'approve';
        const binding = this.data.bindOptions[r.binding],
          target = this.data.people[r.target],
          label = this.data.labels[r.label];
        if (approve && !binding.id && !target) throw Error('请先添加一位家人');
        const detail = binding.id
          ? '绑定到' + binding.name
          : '新建为' + (target ? target.name : '家人') + '的' + label;
        if (
          !(
            await modal({
              title: approve ? '通过加入申请？' : '拒绝加入申请？',
              content: r.name + (approve ? ' · ' + detail : '')
            })
          ).confirm
        )
          return;
        await this.action('reviewApplication', {
          id: r.id,
          approve,
          personId: binding.id,
          target: (target && target.id) || '',
          label
        });
        await this.load();
      });
    },
    admin(e) {
      return this.run(async () => {
        const mode = e.currentTarget.dataset.mode,
          to = this.data.users[this.data.transferIndex];
        const titles = {
          offer: '发起管理员移交？',
          accept: '接受管理员身份？',
          succeed: '申请接任管理员？',
          cancel: '结束此次交接？'
        };
        if (
          !(
            await modal({
              title: titles[mode],
              content:
                mode === 'offer'
                  ? '接任人：' + to.name
                  : mode === 'succeed'
                    ? '家人可在七天内提出异议。'
                    : '此次变更仅涉及家庭管理权限。'
            })
          ).confirm
        )
          return;
        await this.action('manageAdmin', {
          mode,
          personId: this.data.ownerPerson,
          userId: (to && to.id) || ''
        });
        await this.load();
      });
    },
    // Partner network linking (independent spaces)
    requestPartnerLink() {
      return this.run(async () => {
        const person = this.data.people[this.data.partnerPersonIndex];
        if (!person) throw Error('请先选择本家庭中的配偶人物');
        await this.action('requestPartnerLink', {
          personId: person.id,
          code: this.data.partnerCode,
          partnerPersonName: this.data.partnerHint
        });
        this.setData({ partnerCode: '', partnerHint: '' });
        await this.load();
        wx.showToast({ title: '已发送联图申请', icon: 'success' });
      });
    },
    respondPartner(e) {
      return this.run(async () => {
        const linkId = e.currentTarget.dataset.id;
        const approve = e.currentTarget.dataset.approve === '1';
        const person = this.data.people[this.data.respondPersonIndex];
        if (approve && !person) throw Error('请选择本家庭中对应的配偶人物');
        await this.action('respondPartnerLink', {
          linkId,
          approve,
          personBId: approve ? person.id : ''
        });
        await this.load();
      });
    },
    openPartnerTree(e) {
      const linkId = e.currentTarget.dataset.id;
      openPage(this, {
        url: '/pages/relations/index?familyId=' + this.familyId + '&partnerLinkId=' + encodeURIComponent(linkId)
      });
    },
    pickSharedChild(e) {
      const { linkIndex, field } = e.currentTarget.dataset;
      this.setData({ ['partnerLinks[' + linkIndex + '].' + field]: Number(e.detail.value) });
    },
    addSharedChild(e) {
      return this.run(async () => {
        const link = this.data.partnerLinks[e.currentTarget.dataset.linkIndex];
        if (!link) return;
        const childA = (link.peopleA || [])[link.pickA || 0];
        const childB = (link.peopleB || [])[link.pickB || 0];
        if (!childA || !childB) throw Error('请先选择双方家庭对应的共同子女');
        const nextPairs = (link.sharedChildPairs || []).filter(
          (p) => p.childAId !== childA.id && p.childBId !== childB.id
        );
        nextPairs.push({ childAId: childA.id, childBId: childB.id });
        await this.action('updatePartnerSharedChildren', { linkId: link.id, sharedChildPairs: nextPairs });
        await this.load();
        wx.showToast({ title: '已保存共同子女配对', icon: 'success' });
      });
    },
    removeSharedChild(e) {
      return this.run(async () => {
        const { linkId, pairIndex } = e.currentTarget.dataset;
        const link = (this.data.partnerLinks || []).find((l) => l.id === linkId);
        if (!link) return;
        const nextPairs = (link.sharedChildPairs || []).filter((_, i) => i !== Number(pairIndex));
        await this.action('updatePartnerSharedChildren', { linkId: link.id, sharedChildPairs: nextPairs });
        await this.load();
      });
    },
    unlinkPartner(e) {
      return this.run(async () => {
        const linkId = e.currentTarget.dataset.id;
        if (
          !(
            await modal({
              title: '解除伴侣关系网联结？',
              content: '双方家庭各自的数据、人物与故事均保持不变。'
            })
          ).confirm
        )
          return;
        await this.action('unlinkPartnerNetwork', { linkId });
        await this.load();
      });
    },
    start(e) {
      return this.run(async () => {
        await this.action('startMerge', { code: e.detail.value.code || '', invite: this.invite });
        await this.load();
      });
    },
    response(e) {
      return this.run(async () => {
        const j = this.data.merge;
        if (
          !(
            await modal({
              title: '同意合并申请？',
              content: '发起方还需要核对人物和管理员。'
            })
          ).confirm
        )
          return;
        await this.action('respondMerge', {
          id: j.id,
          approve: true,
          adminId: this.data.adminIndex ? j.adminB : j.adminA,
          name: e.detail.value.name || j.aName
        });
        await this.load();
      });
    },
    decline() {
      return this.run(async () => {
        await this.action('respondMerge', { id: this.data.merge.id, approve: false });
        await this.load();
      });
    },
    match(e) {
      this.setData(
        { ['matches[' + e.currentTarget.dataset.index + '].choice']: Number(e.detail.value) },
        () => this.refreshMergePreview()
      );
    },
    confirm() {
      return this.run(async () => {
        const j = this.data.merge,
          pairs = this.data.matches
            .filter((m) => m.choice)
            .map((m) => ({ a: this.data.matchOptions[m.choice].id, b: m.id }));
        if (this.data.mergePreview && !this.data.mergePreview.canConfirm) {
          throw Error('请先处理下方的归属或亲子冲突，再确认合并');
        }
        if (
          !(
            await modal({
              title: '确认合并两个家庭？',
              content:
                '保留家庭名“' +
                j.name +
                '”，共合并 ' +
                pairs.length +
                ' 对人物。重复人物的故事将交给发起方档案管理人。'
            })
          ).confirm
        )
          return;
        await this.action('confirmMerge', { id: j.id, pairs });
        await this.advance(j.id);
      });
    },
    async advance(id) {
      let status;
      do {
        const r = await this.action('advanceMerge', { id });
        status = r.status;
      } while (this.active && ['migrating', 'reverting'].includes(status));
      if (this.active) {
        await account.refresh();
        if (status === 'done' || status === 'reverted') wx.reLaunch({ url: '/pages/family/index' });
        else await this.load();
      }
    },
    resume() {
      return this.run(() => this.advance(this.data.merge.id));
    },
    undo() {
      return this.run(async () => {
        if (
          !(
            await modal({
              title: '撤销这次家庭合并？',
              content: '两个家庭将恢复独立，成员与故事重新归属到原家庭。'
            })
          ).confirm
        )
          return;
        const id = this.data.merge.id;
        await this.action('revertMerge', { id });
        await this.advance(id);
      });
    }
  })
);
