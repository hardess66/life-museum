const { readablePage } = require('../../services/reading');
const { getRepository, uid } = require('../../services/repository');
const account = require('../../services/account');
const { options, kinds, kindValues, genders, genderValues } = require('../../services/relationshipOptions');
Page(
  readablePage({
    data: {
      creating: false,
      people: [],
      targetIndex: 0,
      options,
      relationIndex: -1,
      kinds,
      kindIndex: 0,
      genders,
      genderIndex: 0,
      deceased: false,
      name: '',
      birthDate: '',
      bio: '',
      busy: false,
      error: ''
    },
    onLoad(q) {
      const session = account.snapshot();
      if (!session) {
        wx.reLaunch({ url: '/pages/login/index' });
        return;
      }
      this._creating = q.create === '1';
      this._familyId = q.familyId || session.familyId;
      if (this._creating) {
        const family = session.families.find((f) => f.id === this._familyId);
        if (!family || (family.adminId ? family.adminId !== session.user.id : family.role !== 'owner')) {
          this.setData({ blocked: true, error: '只有家庭管理员可以添加家人' });
          return;
        }
        const placeholder = (family.treePlaceholders || []).find((p) => p.id === q.placeholder);
        this._placeholder = placeholder && placeholder.id;
        const relationIndex = options.indexOf(q.label);
        const impliedGender = ['父亲', '儿子'].includes(q.label)
          ? 'male'
          : ['母亲', '女儿'].includes(q.label)
            ? 'female'
            : '';
        this.setData({
          creating: true,
          placeholder: !!placeholder,
          people: family.people,
          relationIndex,
          genderIndex: genderValues.indexOf(placeholder ? placeholder.gender : impliedGender),
          targetIndex: Math.max(
            0,
            family.people.findIndex((p) => p.id === (q.relationTo || session.personId))
          )
        });
      } else {
        try {
          const p = getRepository().read().person;
          this.setData({
            name: p.name,
            birthDate: p.birthDate || String(p.birthYear || ''),
            genderIndex: Math.max(0, genderValues.indexOf(p.gender)),
            deceased: !!p.deceased,
            bio: p.bio || ''
          });
        } catch (e) {
          this.setData({ blocked: true, error: e.message });
        }
      }
    },
    input(e) {
      this.setData({ [e.currentTarget.dataset.field]: e.detail.value });
    },
    choose(e) {
      const field = e.currentTarget.dataset.field,
        value = Number(e.detail.value);
      const next = { [field]: value };
      if (field === 'relationIndex') {
        const label = options[value];
        if (['父亲', '儿子'].includes(label)) next.genderIndex = 1;
        if (['母亲', '女儿'].includes(label)) next.genderIndex = 2;
      }
      this.setData(next);
    },
    async save() {
      if (this.data.busy || this.data.blocked) return;
      this.setData({ busy: true, error: '' });
      try {
        const d = this.data,
          person = {
            name: d.name,
            birthDate: d.birthDate,
            gender: genderValues[d.genderIndex],
            deceased: d.deceased,
            bio: d.bio
          };
        if (this._creating) {
          const target = d.people[d.targetIndex],
            label = options[d.relationIndex];
          if (target && !this._placeholder && !label) throw new Error('请选择新家人与谁是什么关系');
          const relation = this._placeholder
            ? { placeholderId: this._placeholder }
            : target
              ? { target: target.id, label, kind: kindValues[d.kindIndex] }
              : undefined;
          this._requestId = this._requestId || uid('request');
          await account.createPerson(person, this._requestId, this._familyId, relation);
        } else {
          const repo = getRepository();
          repo.savePerson(person);
          await repo.sync();
          await account.refresh();
        }
        wx.reLaunch({ url: '/pages/relations/index?familyId=' + this._familyId });
      } catch (e) {
        this.setData({ error: e.message });
      } finally {
        this.setData({ busy: false });
      }
    }
  })
);
