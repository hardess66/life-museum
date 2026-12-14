const { sortEvents, formatTime } = require('../utils/events');
const { storyPhotoIds } = require('./storyLinks');

// Built-in offline coordinate lookup for Chinese provinces, major cities, historical names & overseas hubs.
const PLACES = {
  北京: [39.9042, 116.4074], 北平: [39.9042, 116.4074], 上海: [31.2304, 121.4737],
  天津: [39.0842, 117.201], 重庆: [29.563, 106.5516], 哈尔滨: [45.8038, 126.535],
  长春: [43.8171, 125.3235], 沈阳: [41.8057, 123.4315], 奉天: [41.8057, 123.4315],
  大连: [38.914, 121.6147], 鞍山: [41.1085, 122.9946], 抚顺: [41.8809, 123.9572],
  丹东: [40.0005, 124.3544], 吉林: [43.8378, 126.5496], 齐齐哈尔: [47.3543, 123.9182],
  大庆: [46.5893, 125.1046], 牡丹江: [44.5517, 129.6332], 佳木斯: [46.7999, 130.3189],
  呼和浩特: [40.8426, 111.7492], 包头: [40.6574, 109.8404], 赤峰: [42.2578, 118.8869],
  石家庄: [38.0428, 114.5149], 唐山: [39.6309, 118.1802], 保定: [38.874, 115.4646],
  邯郸: [36.6256, 114.539], 秦皇岛: [39.9354, 119.6005], 张家口: [40.7676, 114.8863],
  承德: [40.953, 117.9624], 沧州: [38.3044, 116.8388], 廊坊: [39.538, 116.6838],
  太原: [37.8706, 112.5489], 大同: [40.0768, 113.3001], 运城: [35.0264, 111.007],
  临汾: [36.088, 111.519], 长治: [36.1954, 113.1163],
  济南: [36.6512, 117.1201], 青岛: [36.0671, 120.3826], 烟台: [37.4638, 121.4479],
  威海: [37.5131, 122.1204], 潍坊: [36.7067, 119.1618], 淄博: [36.8135, 118.055],
  临沂: [35.1047, 118.3564], 济宁: [35.4149, 116.5871], 泰安: [36.2003, 117.0876],
  聊城: [36.4567, 115.9854], 菏泽: [35.2338, 115.4807], 德州: [37.4341, 116.3575],
  郑州: [34.7466, 113.6254], 洛阳: [34.6197, 112.454], 开封: [34.7971, 114.3076],
  安阳: [36.0976, 114.3928], 新乡: [35.303, 113.9268], 南阳: [32.9906, 112.5283],
  信阳: [32.147, 114.0913], 商丘: [34.4142, 115.6564], 许昌: [34.0355, 113.8526],
  南京: [32.0603, 118.7969], 苏州: [31.299, 120.5853], 无锡: [31.4912, 120.3119],
  常州: [31.8112, 119.9741], 徐州: [34.2058, 117.2841], 扬州: [32.3942, 119.4129],
  南通: [31.9802, 120.8943], 镇江: [32.1878, 119.4258], 盐城: [33.3474, 120.1636],
  淮安: [33.6104, 119.0153], 连云港: [34.5967, 119.2216], 泰州: [32.4558, 119.9231],
  杭州: [30.2741, 120.1551], 宁波: [29.8683, 121.544], 温州: [27.9938, 120.6994],
  绍兴: [30.0298, 120.5803], 嘉兴: [30.7468, 120.7555], 金华: [29.0791, 119.6474],
  湖州: [30.8943, 120.0868], 台州: [28.6564, 121.4208], 舟山: [29.9855, 122.2072],
  丽水: [28.4676, 119.9228], 衢州: [28.97, 118.8595],
  合肥: [31.8206, 117.2272], 芜湖: [31.3529, 118.4329], 蚌埠: [32.9163, 117.3897],
  安庆: [30.5429, 117.0635], 黄山: [29.7147, 118.3375], 阜阳: [32.8896, 115.8142],
  马鞍山: [31.6705, 118.5068], 淮南: [32.6255, 116.9999],
  福州: [26.0745, 119.2965], 厦门: [24.4798, 118.0894], 泉州: [24.8741, 118.6757],
  漳州: [24.513, 117.6471], 莆田: [25.4541, 119.0078], 三明: [26.2634, 117.6387],
  南平: [26.6418, 118.1777], 龙岩: [25.0751, 117.0177], 宁德: [26.6657, 119.5479],
  南昌: [28.682, 115.8579], 九江: [29.7051, 116.0019], 赣州: [25.8318, 114.935],
  景德镇: [29.2688, 117.1784], 上饶: [28.4549, 117.9434], 吉安: [27.113, 114.9929],
  武汉: [30.5928, 114.3055], 汉口: [30.5928, 114.3055], 武昌: [30.5536, 114.3162],
  宜昌: [30.692, 111.2865], 襄阳: [32.009, 112.1224], 荆州: [30.3352, 112.2397],
  黄石: [30.1997, 115.0385], 十堰: [32.6294, 110.798], 黄冈: [30.4539, 114.8723],
  长沙: [28.2282, 112.9388], 株洲: [27.8274, 113.1338], 湘潭: [27.8297, 112.944],
  衡阳: [26.8938, 112.5719], 岳阳: [29.3571, 113.1289], 常德: [29.0316, 111.6985],
  张家界: [29.1171, 110.4792], 郴州: [25.7705, 113.0147], 怀化: [27.5697, 110.0016],
  广州: [23.1291, 113.2644], 深圳: [22.5431, 114.0579], 珠海: [22.271, 113.5767],
  汕头: [23.3541, 116.682], 佛山: [23.0215, 113.1214], 东莞: [23.0207, 113.7518],
  中山: [22.5176, 113.3928], 惠州: [23.1118, 114.4162], 湛江: [21.2707, 110.3594],
  茂名: [21.663, 110.9254], 江门: [22.5787, 113.0819], 肇庆: [23.0472, 112.4651],
  梅州: [24.2886, 116.1222], 潮州: [23.657, 116.6226], 韶关: [24.8104, 113.5975],
  南宁: [22.817, 108.3665], 桂林: [25.2736, 110.2902], 柳州: [24.3255, 109.4159],
  北海: [21.4813, 109.1199], 玉林: [22.6545, 110.181], 梧州: [23.4769, 111.2792],
  海口: [20.044, 110.1983], 三亚: [18.2528, 109.512],
  成都: [30.5728, 104.0668], 绵阳: [31.4675, 104.6791], 宜宾: [28.7518, 104.6434],
  乐山: [29.5521, 103.7656], 南充: [30.8378, 106.1107], 泸州: [28.8718, 105.4423],
  德阳: [31.1269, 104.3979], 自贡: [29.339, 104.7784], 达州: [31.2096, 107.468],
  贵阳: [26.647, 106.6302], 遵义: [27.7257, 106.9274], 安顺: [26.2531, 105.9476],
  昆明: [24.8801, 102.8329], 大理: [25.6065, 100.2676], 丽江: [26.855, 100.2278],
  曲靖: [25.49, 103.7962], 玉溪: [24.352, 102.5465], 西双版纳: [22.0082, 100.7979],
  拉萨: [29.65, 91.1], 日喀则: [29.2669, 88.8806], 林芝: [29.6491, 94.3615],
  西安: [34.3416, 108.9398], 长安: [34.3416, 108.9398], 咸阳: [34.3296, 108.709],
  宝鸡: [34.362, 107.2375], 延安: [36.5854, 109.4896], 汉中: [33.0675, 107.0233],
  榆林: [38.2853, 109.7346], 渭南: [34.4994, 109.5098],
  兰州: [36.0611, 103.8343], 天水: [34.5809, 105.7249], 酒泉: [39.7325, 98.4944],
  敦煌: [40.1421, 94.662], 银川: [38.4872, 106.2309], 西宁: [36.6171, 101.7782],
  乌鲁木齐: [43.8256, 87.6168], 喀什: [39.4704, 75.9898], 伊犁: [43.9169, 81.3241],
  克拉玛依: [45.5799, 84.8892], 石河子: [44.3059, 86.0804],
  香港: [22.3193, 114.1694], 澳门: [22.1987, 113.5439], 台北: [25.033, 121.5654],
  高雄: [22.6273, 120.3014], 台中: [24.1477, 120.6736],
  // Provincial fallbacks
  黑龙江: [45.8038, 126.535], 辽宁: [41.8057, 123.4315], 内蒙古: [40.8426, 111.7492],
  河北: [38.0428, 114.5149], 山西: [37.8706, 112.5489], 山东: [36.6512, 117.1201],
  河南: [34.7466, 113.6254], 江苏: [32.0603, 118.7969], 浙江: [30.2741, 120.1551],
  安徽: [31.8206, 117.2272], 福建: [26.0745, 119.2965], 江西: [28.682, 115.8579],
  湖北: [30.5928, 114.3055], 湖南: [28.2282, 112.9388], 广东: [23.1291, 113.2644],
  广西: [22.817, 108.3665], 海南: [20.044, 110.1983], 四川: [30.5728, 104.0668],
  贵州: [26.647, 106.6302], 云南: [24.8801, 102.8329], 西藏: [29.65, 91.1],
  陕西: [34.3416, 108.9398], 甘肃: [36.0611, 103.8343], 宁夏: [38.4872, 106.2309],
  青海: [36.6171, 101.7782], 新疆: [43.8256, 87.6168], 台湾: [25.033, 121.5654],
  // Major overseas cities
  东京: [35.6762, 139.6503], 新加坡: [1.3521, 103.8198], 纽约: [40.7128, -74.006],
  旧金山: [37.7749, -122.4194], 洛杉矶: [34.0522, -118.2437], 伦敦: [51.5074, -0.1278],
  巴黎: [48.8566, 2.3522], 悉尼: [-33.8688, 151.2093], 墨尔本: [-37.8136, 144.9631],
  多伦多: [43.6532, -79.3832], 温哥华: [49.2827, -123.1207]
};

const PLACE_KEYS = Object.keys(PLACES).sort((a, b) => b.length - a.length);

function resolveCoordinates(placeText, customCoords = {}) {
  const raw = String(placeText || '').trim();
  if (!raw) return null;
  if (customCoords && customCoords[raw] && Number.isFinite(customCoords[raw].latitude) && Number.isFinite(customCoords[raw].longitude)) {
    return { name: raw, latitude: customCoords[raw].latitude, longitude: customCoords[raw].longitude, matched: true };
  }
  for (const key of PLACE_KEYS) {
    if (raw.includes(key)) {
      const [latitude, longitude] = PLACES[key];
      return { name: raw, matchedKey: key, latitude, longitude, matched: true };
    }
  }
  return null;
}

function buildMigrationRoute({ person = null, familyHall = null, state = null, customCoords = {} } = {}) {
  const rawStops = [];
  const ancestral = familyHall && String(familyHall.ancestralHome || '').trim();
  if (ancestral) {
    rawStops.push({
      id: 'stop_ancestral',
      kind: 'ancestral',
      tag: '家族祖籍',
      location: ancestral,
      year: null,
      yearLabel: '祖籍源流',
      events: [],
      photos: []
    });
  }
  const profile = (state && state.person) || person || {};
  const birthPlace = String(profile.birthPlace || '').trim();
  const birthYear = Number(profile.birthYear || String(profile.birthDate || '').slice(0, 4)) || null;
  if (birthPlace) {
    rawStops.push({
      id: 'stop_birth',
      kind: 'birth',
      tag: '出生地',
      location: birthPlace,
      year: birthYear,
      yearLabel: birthYear ? birthYear + ' 年出生' : '出生地',
      events: [],
      photos: []
    });
  }

  const confirmed = sortEvents(((state && state.events) || []).filter(e => e.status === 'confirmed' && String(e.location || '').trim()));
  for (const event of confirmed) {
    const loc = String(event.location).trim();
    const year = event.time && Number.isInteger(event.time.startYear) ? event.time.startYear : null;
    const photos = state ? storyPhotoIds(state, event).slice(0, 4) : [];
    rawStops.push({
      id: 'stop_' + event.id,
      kind: 'story',
      tag: event.isMilestone ? '里程碑' : (event.type || '经历'),
      location: loc,
      year,
      yearLabel: year ? year + ' 年' : formatTime(event.time) || '时间待补',
      events: [{ id: event.id, title: event.title, yearLabel: formatTime(event.time), summary: event.summary }],
      photos
    });
  }

  // Merge consecutive stops with the same resolved city/location
  const stops = [];
  for (const stop of rawStops) {
    const coords = resolveCoordinates(stop.location, customCoords);
    const key = coords ? (coords.matchedKey || coords.name) : stop.location;
    const prev = stops[stops.length - 1];
    if (prev && prev.mergeKey === key) {
      prev.events = prev.events.concat(stop.events);
      prev.photos = [...new Set(prev.photos.concat(stop.photos))].slice(0, 4);
      if (!prev.year && stop.year) {
        prev.year = stop.year;
        prev.yearLabel = stop.yearLabel;
      } else if (prev.year && stop.year && stop.year !== prev.year) {
        prev.yearEnd = stop.year;
        prev.yearLabel = prev.year + '–' + stop.year + ' 年';
      }
      if (stop.kind === 'birth' && prev.kind === 'ancestral') prev.tag = '祖籍 · 出生地';
      continue;
    }
    stops.push({
      ...stop,
      mergeKey: key,
      latitude: coords ? coords.latitude : null,
      longitude: coords ? coords.longitude : null,
      mapped: !!coords
    });
  }

  const mappedStops = stops.filter(s => s.mapped);
  const markers = mappedStops.map((s, idx) => ({
    id: idx + 1,
    stopId: s.id,
    latitude: s.latitude,
    longitude: s.longitude,
    title: s.location,
    width: 24,
    height: 24,
    callout: {
      content: (idx + 1) + '. ' + s.location + (s.yearLabel ? ' (' + s.yearLabel + ')' : ''),
      color: '#252b32',
      fontSize: 13,
      borderRadius: 8,
      bgColor: '#ffffff',
      padding: 6,
      display: 'ALWAYS'
    }
  }));

  const polyline = mappedStops.length >= 2
    ? [{
        points: mappedStops.map(s => ({ latitude: s.latitude, longitude: s.longitude })),
        color: '#252b32CC',
        width: 3,
        arrowLine: true,
        dottedLine: false
      }]
    : [];

  return {
    stops,
    mappedStops,
    unmappedStops: stops.filter(s => !s.mapped),
    markers,
    polyline
  };
}

module.exports = { PLACES, resolveCoordinates, buildMigrationRoute };
