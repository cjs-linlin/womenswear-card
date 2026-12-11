const { developmentApi } = require('./api');
let loading;
function loadBrandFont() {
  if (loading) return loading;
  const origin = developmentApi();
  if (!origin || typeof wx.loadFontFace !== 'function') return Promise.resolve(false);
  loading = new Promise(resolve => {
    let settled = false;
    const finish = ok => { if (settled) return; settled = true; clearTimeout(timer); resolve(ok); };
    const timer = setTimeout(() => finish(false), 8000);
    try { wx.loadFontFace({global:true,family:'Cormorant Garamond',source:`url("${origin}/admin/assets/fonts/cormorant-garamond.ttf")`,success:()=>finish(true),fail:()=>finish(false)}); }
    catch { finish(false); }
  });
  return loading;
}
module.exports = { loadBrandFont };
