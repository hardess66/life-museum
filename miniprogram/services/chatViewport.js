// Measure the actual fixed viewport: windowHeight can lag behind a keyboard or
// window resize. Subtract only the keyboard area not already removed by the host.
function keyboardInset(fullHeight, visibleHeight, keyboardHeight) {
  return Math.max(0, keyboardHeight - Math.max(0, fullHeight - visibleHeight));
}
function inputMetrics(size, lines) {
  const lineHeight = Math.ceil((size - 2) * 1.5);
  return { inputLineHeight: lineHeight, inputHeight: lineHeight * Math.min(4, Math.max(1, lines || 1)) };
}
function createChatViewport(page, platform) {
  let active = false, keyboardHeight = 0, fullHeight = 0, width = 0;
  function refresh() {
    if (!active) return;
    const info = platform.getWindowInfo();
    const apply = rect => {
      if (!active) return;
      const height = rect && rect.height || info.windowHeight;
      const nextWidth = rect && rect.width || info.windowWidth;
      if (!(height > 0)) return;
      if (!fullHeight || nextWidth !== width || (!keyboardHeight && (!page.data.inputFocus || height >= fullHeight))) fullHeight = height;
      width = nextWidth;
      const safeBottom = info.safeArea ? Math.max(0, info.screenHeight - info.safeArea.bottom) : 0;
      const inset = keyboardInset(fullHeight, height, keyboardHeight);
      const patch = { recommendationMaxHeight: Math.min(248, Math.floor((height - inset) / 3)), keyboardOpen: keyboardHeight > 0, keyboardInset: inset, safeBottom };
      const capsule = platform.getMenuButtonBoundingClientRect();
      if (capsule.bottom > 0) patch.navTop = capsule.bottom + 10;
      page.setData(patch);
      page.afterLayout(() => { page.measureScroll(); if (page._followTail) page.scrollLatest(); });
    };
    platform.createSelectorQuery().in(page).select('.viewport-probe').boundingClientRect(apply).exec();
  }
  function keyboard(event) {
    if (!active) return;
    const detail = event.detail || event;
    keyboardHeight = Math.max(0, Number(detail.height) || 0);
    refresh();
  }
  return {
    start() { if (active) return; active = true; platform.onKeyboardHeightChange(keyboard); refresh(); },
    stop() { active = false; platform.offKeyboardHeightChange(keyboard); keyboardHeight = 0; page.setData({ keyboardOpen: false, keyboardInset: 0, inputFocus: false }); },
    refresh, keyboard
  };
}
module.exports = { createChatViewport, keyboardInset, inputMetrics };
