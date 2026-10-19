const { readablePage } = require('../../services/reading');
const { openPage } = require('../../utils/navigation');
const account = require('../../services/account');
Page(readablePage({
  data: { people: [], error: '' },
  onShow() { try { const s = account.snapshot(); if (!s) { wx.reLaunch({ url: '/pages/login/index' }); return; } const family = s.families.find(f => f.id === s.familyId) || s.families[0]; this.setData({ people: family ? (family.people || []).slice(0, 4).map(p => ({ id: p.id, name: p.name, initial: p.name.slice(0,1) })) : [], error: '' }); } catch(e) { this.setData({ error: e.message }); } },
  family() { openPage(this, { url: '/pages/family/index' }); }
}));
