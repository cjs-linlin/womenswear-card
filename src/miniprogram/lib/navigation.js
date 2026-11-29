function navigationMetrics() {
  const windowInfo = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
  const top = windowInfo.statusBarHeight || 0;
  const capsule = wx.getMenuButtonBoundingClientRect ? wx.getMenuButtonBoundingClientRect() : null;
  const height = capsule && capsule.height > 0 && capsule.top >= top
    ? capsule.height + (capsule.top - top) * 2
    : 48;
  const padding = capsule && capsule.left > 0 && windowInfo.windowWidth
    ? windowInfo.windowWidth - capsule.left + 6
    : 90;
  return { statusBarHeight: top, navigationHeight: height, navigationPadding: padding };
}

module.exports = { navigationMetrics };
