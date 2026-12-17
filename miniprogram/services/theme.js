// Centralized visual theme tokens for Canvas, Map, and dynamic UI components.
// Active preset: C — Warm Gallery × Muted Slate Blue (暖白画廊 × 克制石板蓝).
// Presets A (warmParchment) and B (celadon) are retained as ready-to-switch backups.

const PRESETS = {
  warmSlate: {
    name: '暖白画廊 × 克制石板蓝',
    bg: '#FAF9F6',
    surface: '#FFFFFF',
    wash: '#F1F3F6',
    washWarm: '#F5F1E9',
    selected: '#E4ECF3',
    line: '#E5E8EC',
    strongLine: '#C7D0DA',
    accent: '#2D5A7B',
    accentSoft: '#EBF2F7',
    ink: '#242A30',
    muted: '#5C6670',
    quiet: '#7A848E',
    avatarBg: '#EFE7DA',
    avatarInk: '#5A4A3A',
    danger: '#B04A44',
    warning: '#966628',
    success: '#3E6E56',
    tree: {
      lineDefault: '#CBD3DC',
      lineFocus: '#2D5A7B',
      lineSpouse: '#8E6D68',
      lineSpouseFocus: '#B86058',
      unionMarried: '#2D5A7B',
      unionDefault: '#8C98A4',
      guideLine: '#E6E9EE',
      guideBg: '#FAF9F6',
      guideText: '#7A848E',
      direct: '#2D5A7B',
      directBg: '#EBF2F7',
      spouse: '#B86058',
      spouseBg: '#FAF0EE',
      collateral: '#4B7A62',
      collateralBg: '#ECF4F0',
      inlaw: '#9E7038',
      inlawBg: '#F9F2E6',
      other: '#7A848E',
      otherBg: '#F1F3F6',
      memorialBg: '#F5F1E9',
      memorialBorder: '#D8C7A8',
      memorialInk: '#7A6648',
      partnerLeftBg: 'rgba(45, 90, 123, 0.035)',
      partnerRightBg: 'rgba(158, 112, 56, 0.04)',
      partnerAxis: '#D2DAE2'
    }
  },
  warmParchment: {
    name: '温润宣纸 × 暖檀陶褐',
    bg: '#FAF7F2',
    surface: '#FFFFFF',
    wash: '#F2ECE1',
    washWarm: '#F4EFE6',
    selected: '#EAE0D2',
    line: '#E6DDD0',
    strongLine: '#CFC5B7',
    accent: '#6E4B3A',
    accentSoft: '#F5EDE4',
    ink: '#2E2620',
    muted: '#7A6E63',
    quiet: '#8F8378',
    avatarBg: '#EFE4D4',
    avatarInk: '#5A4234',
    danger: '#B04A44',
    warning: '#966628',
    success: '#4A755E'
  },
  celadon: {
    name: '月白绢纸 × 松烟青瓷',
    bg: '#F7F8F4',
    surface: '#FFFFFF',
    wash: '#EDF1EA',
    washWarm: '#F3F0E8',
    selected: '#DCE6DE',
    line: '#DFE6DC',
    strongLine: '#C2CEC2',
    accent: '#2E5E4E',
    accentSoft: '#E9F2EE',
    ink: '#24302B',
    muted: '#5D6B64',
    quiet: '#78867F',
    avatarBg: '#EBE5D8',
    avatarInk: '#49544D',
    danger: '#B04A44',
    warning: '#9C7443',
    success: '#2E5E4E'
  }
};

const ACTIVE_THEME_KEY = 'warmSlate';
const THEME = PRESETS[ACTIVE_THEME_KEY];

module.exports = { THEME, PRESETS, ACTIVE_THEME_KEY };
