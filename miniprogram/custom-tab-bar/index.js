const { read } = require('../services/reading');
const tabs = [
  { path: 'pages/life/index', label: '首页', icon: 'life' },
  { path: 'pages/museum/index', label: '博物馆', icon: 'museum' },
  { path: 'pages/relations/index', label: '家族', icon: 'relations' },
  { path: 'pages/mine/index', label: '我的', icon: 'mine' }
];
Component({
  data: { tabs, selected: 0, labelSize: 18 },
  lifetimes: { attached() { this.refresh(); } },
  methods: {
    refresh() {
      const pages = getCurrentPages(), page = pages[pages.length - 1];
      this.setData({ selected: Math.max(0, tabs.findIndex(tab => page && tab.path === page.route)), labelSize: read().size - 2 });
    },
    switchTab(event) {
      const index = Number(event.currentTarget.dataset.index);
      if (this._switching || !tabs[index] || index === this.data.selected) return;
      this._switching = true;
      wx.switchTab({ url: '/' + tabs[index].path, fail: () => wx.showToast({ title: '页面未打开，请重试', icon: 'none' }), complete: () => { this._switching = false; } });
    }
  }
});
