const { developmentApi } = require('./api');
const { chooseAndUpload, createMediaQueue, createMediaControl } = require('./media-upload');
const downloads = new Map();
function mediaPath(merchantId, id) {
  const prefix = '/api/merchants/' + encodeURIComponent(merchantId) + '/media';
  return id ? prefix + '/' + encodeURIComponent(id) : prefix;
}
function assertLocalSession(token) {
  if (!developmentApi() || !token) {
    const error = new Error('请先登录工作台。');
    error.status = 401;
    throw error;
  }
}

function fetchMedia(merchantId, token, id, poster) {
  return new Promise((resolve, reject) => {
    wx.downloadFile({
      url: developmentApi() + mediaPath(merchantId, id) + (poster ? '/poster' : ''),
      header: { Authorization: `Bearer ${token}` },
      timeout: 30000,
      success(result) {
        if (result.statusCode === 200 && result.tempFilePath) {
          resolve(result.tempFilePath);
          return;
        }
        const error = new Error('无法读取此媒体，请重新加载。');
        error.status = result.statusCode;
        reject(error);
      },
      fail() { reject(new Error('媒体下载失败，请重新加载。')); },
    });
  });
}

async function downloadMedia(merchantId, token, id, poster = false) {
  assertLocalSession(token);
  const key = `${merchantId}/${token}/${id}${poster ? '/poster' : ''}`;
  const cached = downloads.get(key);
  if (cached && cached.expires > Date.now()) return cached.pending;
  downloads.delete(key);
  const pending = fetchMedia(merchantId, token, id, poster);
  downloads.set(key, { pending, expires: Date.now() + 180000 });
  if (downloads.size > 150) downloads.delete(downloads.keys().next().value);
  try {
    return await pending;
  } catch (error) {
    if (downloads.get(key)?.pending === pending) downloads.delete(key);
    throw error;
  }
}

async function hydrateMedia(merchantId, token, assets) {
  const results = {};
  for (let offset = 0; offset < assets.length; offset += 4) {
    await Promise.all(assets.slice(offset, offset + 4).map(async (asset) => {
      try {
        const field = asset.kind === 'video' ? 'posterSrc' : 'src';
        results[asset.id] = { ...asset, [field]: await downloadMedia(merchantId, token, asset.id, asset.kind === 'video') };
      } catch (error) {
        if (error.status === 401 || error.status === 403) throw error;
        results[asset.id] = { ...asset, src: '', error: error.message };
      }
    }));
  }
  return results;
}

module.exports = { chooseAndUpload, createMediaQueue, createMediaControl, downloadMedia, hydrateMedia };
