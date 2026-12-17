const { TYPES, PRECISIONS, PRECISION_LABELS } = require('../../utils/events');
const { parseMemoryTime, calendarLabel } = require('../../services/memoryTime');
Component({
  properties: { value: { type: Object, value: null }, showEvidence: { type: Boolean, value: true }, editPeople: { type: Boolean, value: false }, section: { type: String, value: 'all' } },
  data: { types: TYPES, precisions: PRECISION_LABELS, typeIndex: 8, precisionIndex: 6, detailedTime: false, openPanel: '' },
  observers: { value(v) { if (v) { const types = TYPES.includes(v.type) ? TYPES : TYPES.concat(v.type); this.setData({ peopleText: v.people.join('、'), types, typeIndex: types.indexOf(v.type), precisionIndex: Math.max(0, PRECISIONS.indexOf(v.time.precision)) }); } } },
  methods: {
    togglePanel(e) {
      const p = e.currentTarget.dataset.panel;
      this.setData({ openPanel: this.data.openPanel === p ? '' : p });
    },
    toggleMilestone() {
      const value = JSON.parse(JSON.stringify(this.data.value));
      value.isMilestone = !value.isMilestone;
      this.triggerEvent('change', { value });
    },
    pickTypeChip(e) {
      const value = JSON.parse(JSON.stringify(this.data.value));
      value.type = e.currentTarget.dataset.type;
      this.triggerEvent('change', { value });
    },
    people(e) { const value = JSON.parse(JSON.stringify(this.data.value)); value.people = e.detail.value.split(/[、,，]/).map(name => name.trim()); this.triggerEvent('change', { value }); },
    field(e) { const value = JSON.parse(JSON.stringify(this.data.value)); value[e.currentTarget.dataset.field] = e.detail.value; if (e.currentTarget.dataset.field === 'location' && !value.location.trim()) value.location = null; this.triggerEvent('change', { value }); },
    time(e) { const value = JSON.parse(JSON.stringify(this.data.value)); const key = e.currentTarget.dataset.field; if (key === 'raw') value.time = parseMemoryTime(e.detail.value); else { value.time[key] = ['startYear', 'endYear', 'month', 'day'].includes(key) ? (e.detail.value === '' ? null : Number(e.detail.value)) : e.detail.value; value.time.raw = calendarLabel(value.time); } this.triggerEvent('change', { value }); },
    toggleTime() { this.setData({ detailedTime: !this.data.detailedTime }); },
    chooseType(e) { const value = JSON.parse(JSON.stringify(this.data.value)); value.type = this.data.types[Number(e.detail.value)]; this.triggerEvent('change', { value }); },
    choosePrecision(e) { const value = JSON.parse(JSON.stringify(this.data.value)); const precision = PRECISIONS[Number(e.detail.value)]; value.time.precision = precision; if (['unknown', 'age'].includes(precision)) { value.time.startYear = null; value.time.endYear = null; value.time.month = null; value.time.day = null; } if (!['day', 'month'].includes(precision)) value.time.month = null; if (precision !== 'day') value.time.day = null; if (precision !== 'range') value.time.endYear = null; value.time.raw = calendarLabel(value.time); this.triggerEvent('change', { value }); },
    approximate(e) { const value = JSON.parse(JSON.stringify(this.data.value)); value.time.approximate = e.detail.value; value.time.raw = calendarLabel(value.time); this.triggerEvent('change', { value }); },
    milestone(e) { const value = JSON.parse(JSON.stringify(this.data.value)); value.isMilestone = !!e.detail.value; this.triggerEvent('change', { value }); }
  }
});
