const { readablePage } = require('../../services/reading');
const account = require('../../services/account');
const cloud = require('../../services/cloudClient');
const { openPage } = require('../../utils/navigation');
const { buildMigrationRoute } = require('../../services/migrationMap');

Page(readablePage({
  data: {
    personName: '',
    stops: [],
    mappedStops: [],
    markers: [],
    polyline: [],
    latitude: 34.3416,
    longitude: 108.9398,
    scale: 5,
    currentIndex: 0,
    loading: true,
    error: ''
  },
  onLoad(q) {
    this._personId = (q && q.personId) || '';
    this._familyId = (q && q.familyId) || '';
  },
  onShow() {
    this._live = true;
    this.reload();
  },
  onHide() { this._live = false; },
  onUnload() { this._live = false; },
  async reload() {
    const session = account.snapshot();
    if (!session) { wx.reLaunch({ url: '/pages/login/index' }); return; }
    this._personId = this._personId || account.active().personId;
    this._familyId = this._familyId || session.familyId;
    const ctx = account.personContext(this._personId);
    const repo = account.forContext(ctx);
    this.setData({ personName: ctx.person.name, loading: true, error: '' });
    try {
      await repo.sync().catch(() => {});
      const state = repo.read();
      const hall = await cloud.call('getFamilyHall', { familyId: this._familyId }).catch(() => null);
      const route = buildMigrationRoute({
        person: state.person,
        familyHall: hall && hall.spirit,
        state
      });
      // Match any family hall old-house photos whose location overlaps each stop
      const oldHouseItems = ((hall && hall.items) || []).filter(i => i.category === '故居老宅' && i.photoUrl);
      const stopsWithPhotos = await Promise.all(
        route.stops.map(async stop => {
          const urls = await Promise.all(
            (stop.photos || []).slice(0, 3).map(async assetId => {
              try { return (await cloud.call('assetURL', { assetId })).url; } catch (e) { return ''; }
            })
          );
          const houseUrls = oldHouseItems
            .filter(h => h.location && (stop.location.includes(h.location) || h.location.includes(stop.mergeKey || stop.location)))
            .map(h => h.photoUrl);
          return { ...stop, photoUrls: [...new Set([...urls.filter(Boolean), ...houseUrls])].slice(0, 4) };
        })
      );
      if (!this._live) return;
      const firstMapped = route.mappedStops[0];
      this.setData({
        stops: stopsWithPhotos,
        mappedStops: route.mappedStops,
        markers: route.markers,
        polyline: route.polyline,
        latitude: firstMapped ? firstMapped.latitude : 34.3416,
        longitude: firstMapped ? firstMapped.longitude : 108.9398,
        scale: route.mappedStops.length > 1 ? 5 : 9,
        currentIndex: 0,
        loading: false
      });
    } catch (e) {
      if (this._live) this.setData({ loading: false, error: e.message });
    }
  },
  focusStop(index) {
    const stop = this.data.stops[index];
    if (!stop) return;
    this.setData({ currentIndex: index });
    if (stop.mapped) {
      this.setData({ latitude: stop.latitude, longitude: stop.longitude, scale: 9 });
      if (wx.createMapContext) {
        try {
          wx.createMapContext('migration-map', this).moveToLocation({
            latitude: stop.latitude,
            longitude: stop.longitude
          });
        } catch (ignored) {}
      }
    }
  },
  swiperChanged(e) {
    this.focusStop(Number(e.detail.current));
  },
  markerTapped(e) {
    const markerId = Number(e.detail.markerId);
    const marker = this.data.markers.find(m => m.id === markerId);
    if (!marker) return;
    const idx = this.data.stops.findIndex(s => s.id === marker.stopId);
    if (idx >= 0) this.focusStop(idx);
  },
  tapStopChip(e) {
    this.focusStop(Number(e.currentTarget.dataset.index));
  },
  openEvent(e) {
    const id = e.currentTarget.dataset.id;
    openPage(this, { url: '/pages/event-detail/index?id=' + encodeURIComponent(id) + '&personId=' + encodeURIComponent(this._personId) });
  }
}));
