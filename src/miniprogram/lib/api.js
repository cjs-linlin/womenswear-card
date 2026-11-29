const LOCAL_API = 'http://127.0.0.1:8787';
// Set only in an isolated preview build with a same-network test service.
const PHONE_PREVIEW_API = '';

function developmentApi() {
  try {
    const device = wx.getDeviceInfo ? wx.getDeviceInfo() : wx.getSystemInfoSync();
    const account = wx.getAccountInfoSync ? wx.getAccountInfoSync() : {};
    const version = account.miniProgram && account.miniProgram.envVersion;
    if (version && version !== 'develop') return '';
    if (device.platform === 'devtools') return PHONE_PREVIEW_API || LOCAL_API;
    return version === 'develop' && ['ios', 'android'].includes(device.platform) ? PHONE_PREVIEW_API : '';
  } catch {
    return '';
  }
}

function request(path, { method = 'GET', token, data, timeout = 8000, onTask } = {}) {
  const origin = developmentApi();
  if (!origin) {
    return Promise.reject(new Error('服务暂不可用，请稍后重试。'));
  }

  const header = {};
  if (token) header.Authorization = `Bearer ${token}`;
  if (data !== undefined) header['Content-Type'] = 'application/json';

  return new Promise((resolve, reject) => {
    const task = wx.request({
      url: origin + path,
      method,
      header,
      data,
      timeout,
      success(response) {
        if (response.statusCode >= 200 && response.statusCode < 300) {
          resolve(response.data);
          return;
        }
        const details = response.data && response.data.error;
        const message = details && details.message;
        const error = new Error(message || '请求失败，请重试。');
        error.status = response.statusCode;
        reject(error);
      },
      fail() {
        reject(new Error('暂时无法连接，请稍后重试。'));
      },
    });
    onTask?.(task);
  });
}

module.exports = { developmentApi, request };
