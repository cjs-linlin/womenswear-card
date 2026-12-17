const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.4v13.2L19 12z" fill="currentColor"/></svg>';
const VOLUME_ON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5v5h3.6L12 18V6L7.6 9.5H4z" fill="currentColor" stroke="none"/><path d="M15.5 9a4.4 4.4 0 0 1 0 6"/><path d="M18 6.5a8 8 0 0 1 0 11"/></svg>';
const VOLUME_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5v5h3.6L12 18V6L7.6 9.5H4z" fill="currentColor" stroke="none"/><path d="m16 9.5 5 5"/><path d="m21 9.5-5 5"/></svg>';

// Minimal magazine-style player shared by /m preview and visitor /c: no native controls.
export function videoPlayerHtml({ src, poster = '', label = '视频', className = '' } = {}) {
  const source = String(src || '') + (poster ? '' : '#t=0.001');
  return `<div class="mag-video${className ? ' ' + esc(className) : ''} is-muted" data-mag-video>
    <video src="${esc(source)}"${poster ? ` poster="${esc(poster)}"` : ''} muted playsinline webkit-playsinline x5-video-player-type="h5" disablepictureinpicture preload="metadata" aria-label="${esc(label)}"></video>
    <button type="button" class="mag-video-toggle" data-mag-video-toggle aria-label="播放视频"><span class="mag-video-play" aria-hidden="true">${PLAY}</span></button>
    <button type="button" class="mag-video-mute" data-mag-video-mute aria-label="取消静音" aria-pressed="false"><span class="mag-icon-unmuted" aria-hidden="true">${VOLUME_ON}</span><span class="mag-icon-muted" aria-hidden="true">${VOLUME_OFF}</span></button>
    <div class="mag-video-progress" aria-hidden="true"><span data-mag-video-progress></span></div>
  </div>`;
}

const boundRoots = new WeakSet();

function playerOf(node) {
  return node && typeof node.closest === 'function' ? node.closest('[data-mag-video]') : null;
}

export function syncVideoPlayer(player) {
  if (!player) return;
  const video = player.querySelector('video');
  if (!video) return;
  const playing = !video.paused && !video.ended;
  player.classList.toggle('is-playing', playing);
  player.classList.toggle('is-muted', Boolean(video.muted));
  const toggle = player.querySelector('[data-mag-video-toggle]');
  if (toggle) toggle.setAttribute('aria-label', playing ? '暂停视频' : '播放视频');
  const mute = player.querySelector('[data-mag-video-mute]');
  if (mute) {
    mute.setAttribute('aria-label', video.muted ? '取消静音' : '静音');
    mute.setAttribute('aria-pressed', String(Boolean(video.muted)));
  }
  const bar = player.querySelector('[data-mag-video-progress]');
  if (bar) {
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const percent = duration ? Math.min(100, Math.max(0, video.currentTime / duration * 100)) : 0;
    bar.style.width = percent.toFixed(1) + '%';
  }
}

export function bindMagVideos(root, { onPlay, onPause } = {}) {
  if (!root || typeof root.addEventListener !== 'function' || boundRoots.has(root)) return false;
  boundRoots.add(root);
  const pauseOthers = player => {
    for (const other of root.querySelectorAll('[data-mag-video]')) {
      if (other === player) continue;
      const video = other.querySelector('video');
      if (video && !video.paused) video.pause();
    }
  };
  root.addEventListener('click', event => {
    const target = event.target && typeof event.target.closest === 'function' ? event.target : null;
    if (!target) return;
    const muteButton = target.closest('[data-mag-video-mute]');
    if (muteButton) {
      const player = playerOf(muteButton), video = player?.querySelector('video');
      if (video) {
        video.muted = !video.muted;
        syncVideoPlayer(player);
      }
      event.preventDefault(); event.stopPropagation();
      return;
    }
    const player = playerOf(target);
    if (!player) return;
    if (!target.closest('[data-mag-video-toggle]') && !target.closest('video') && target !== player) return;
    const video = player.querySelector('video');
    if (!video) return;
    event.preventDefault(); event.stopPropagation();
    if (video.paused || video.ended) {
      pauseOthers(player);
      const started = video.play?.();
      if (started && typeof started.catch === 'function') started.catch(() => syncVideoPlayer(player));
    } else {
      video.pause?.();
    }
    syncVideoPlayer(player);
  });
  root.addEventListener('play', event => {
    const video = event.target;
    if (!video || video.tagName !== 'VIDEO') return;
    const player = playerOf(video);
    if (!player) return;
    pauseOthers(player);
    syncVideoPlayer(player);
    onPlay?.(player, video);
  }, true);
  const paused = event => {
    const video = event.target;
    if (!video || video.tagName !== 'VIDEO') return;
    const player = playerOf(video);
    if (!player) return;
    syncVideoPlayer(player);
    onPause?.(player, video);
  };
  root.addEventListener('pause', paused, true);
  root.addEventListener('ended', paused, true);
  root.addEventListener('volumechange', event => {
    const video = event.target;
    if (video?.tagName === 'VIDEO') syncVideoPlayer(playerOf(video));
  }, true);
  root.addEventListener('timeupdate', event => {
    const video = event.target;
    if (video?.tagName === 'VIDEO') syncVideoPlayer(playerOf(video));
  }, true);
  root.addEventListener('loadedmetadata', event => {
    const video = event.target;
    if (video?.tagName === 'VIDEO') syncVideoPlayer(playerOf(video));
  }, true);
  return true;
}
