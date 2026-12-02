const { readablePage } = require('../../services/reading');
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
      matches: [],
      users: [],
      people: [],
      bindOptions: [],
      labels: ['父亲', '母亲', '配偶', '儿子', '女儿', '兄弟姐妹'],
      adminOptions: ['发起家庭的管理员', '接受家庭的管理员'],
      adminIndex: 0,
      transferIndex: 0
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
        const m = await cloud.call('familyManagement', { familyId: f.id });
        const users = m.users.filter((u) => u.id !== session.user.id),
          options = [{ id: '', name: '新建人物' }, ...f.people.filter((p) => !p.claimed)];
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
          matches: [],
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
        matchOptions: options,
        matches: (j.right || []).map((p) => ({
          ...p,
          choice: Math.max(
            0,
            options.findIndex((k) => k.id === p.recommended)
          )
        }))
      });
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
      this.setData({ ['matches[' + e.currentTarget.dataset.index + '].choice']: Number(e.detail.value) });
    },
    confirm() {
      return this.run(async () => {
        const j = this.data.merge,
          pairs = this.data.matches
            .filter((m) => m.choice)
            .map((m) => ({ a: this.data.matchOptions[m.choice].id, b: m.id }));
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
