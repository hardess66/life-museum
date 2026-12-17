const { guard } = require('../../utils/page');
const account = require('../../services/account');
const { readablePage } = require('../../services/reading');
const { openPage } = require('../../utils/navigation');
Page(readablePage({
  data: { person: null, eventsCount: 0, recordsCount: 0, error: '' },
  onShow() {
    try {
      const s = guard();
      if (s) {
        const eventsCount = (s.events || []).filter(e => e.status === 'confirmed').length;
        this.setData({
          person: s.person,
          initial: s.person.name.slice(0, 1),
          eventsCount,
          recordsCount: s.records.length,
          syncLabel: account.getRepository().status().label,
          error: ''
        });
      }
    } catch (e) {
      this.setData({ error: e.message });
    }
  },
  profile() { openPage(this, { url: '/pages/profile/index' }); },
  museum() { openPage(this, { url: '/pages/museum/index' }); },
  records() { openPage(this, { url: '/pages/records/index' }); },
  family() { openPage(this, { url: '/pages/relations/index' }); },
  sync() { openPage(this, { url: '/pages/sync/index' }); },
  settings() { openPage(this, { url: '/pages/settings/index' }); }
}));
