const { copy } = require('./home-model');
// The API trims DTO text. Compare that canonical form while keeping the current
// input untouched until the server acknowledges it.
const canonical = value => typeof value === 'string' ? value.trim() : Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, canonical(entry)])) : value;
const equal = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

// One owner + one scope per controller. Account changes dispose the old generation.
// Intent is retained independently of the acknowledged server value.
function createHomeSaveController({ read, write, select, onState = () => {}, onSaved = () => {}, onAccessError = () => {} }) {
  let confirmed, desired, record, sequence = 0, generation = 1, running = null, disposed = false, error = '', conflict = false, pending = false;
  const snapshot = () => ({ record: copy(record), confirmed: copy(confirmed), desired: copy(desired), sequence, saving: Boolean(running), pending, error, conflict });
  const emit = () => { if (!disposed) onState(snapshot()); };
  const alive = gen => !disposed && gen === generation;
  function acknowledge(remote, sentSequence, sentValue) {
    record = copy(remote); confirmed = copy(select(remote));
    if (sequence === sentSequence && equal(desired, sentValue)) desired = copy(confirmed);
    pending = !equal(desired, confirmed); error = ''; conflict = false;
  }
  async function reconcile(gen, baseline, sent, sentSequence, allowReplay) {
    const remote = await read();
    if (!alive(gen)) return false;
    const remoteValue = select(remote);
    if (equal(remoteValue, sent)) { acknowledge(remote, sentSequence, sent); onSaved(copy(remote)); return true; }
    record = copy(remote);
    if (equal(remoteValue, baseline) && allowReplay) { confirmed = copy(remoteValue); return true; }
    conflict = true; error = '此模块已在其他位置更新，草稿已保留。请检查后重试保存。'; pending = true; return false;
  }
  async function drain(force) {
    if (disposed || !record) return snapshot();
    if (running) return running;
    if (!pending || (error && !force)) return snapshot();
    const gen = generation;
    const job = (async () => {
      let replayed = false;
      while (alive(gen) && pending) {
        const sentSequence = sequence, sent = copy(desired), baseline = copy(confirmed);
        try {
          const remote = await write(record.dataVersion, sent);
          if (!alive(gen)) return snapshot();
          // The server command and its subsequent read are separate operations.
          // Another writer can update this scope in that gap.
          if (!equal(select(remote), sent)) { record = copy(remote); conflict = true; error = '此模块已在其他位置更新，草稿已保留。请检查后重试保存。'; pending = true; return snapshot(); }
          acknowledge(remote, sentSequence, sent); onSaved(copy(remote)); replayed = false;
        } catch (failure) {
          if (!alive(gen)) return snapshot();
          if (failure.status === 401 || failure.status === 403) { error = failure.message; onAccessError(failure); return snapshot(); }
          if (failure.status === 409) {
            try {
              const safe = await reconcile(gen, baseline, sent, sentSequence, !replayed);
              if (!safe) return snapshot();
              replayed = true; continue;
            } catch (refreshFailure) { if (!alive(gen)) return snapshot(); error = refreshFailure.message || '版本核对失败，草稿已保留。'; if ([401, 403].includes(refreshFailure.status)) onAccessError(refreshFailure); return snapshot(); }
          }
          error = failure.message || '保存失败，草稿已保留。'; pending = true; return snapshot();
        }
        emit();
      }
      return snapshot();
    })();
    running = job; emit();
    try { return await job; } finally { if (alive(gen)) { running = null; emit(); } }
  }
  return {
    state: snapshot,
    start(remote) { if (disposed) return; record = copy(remote); confirmed = copy(select(remote)); desired = copy(confirmed); sequence++; pending = false; error = ''; conflict = false; emit(); },
    setDesired(value, { save = true } = {}) { if (disposed || !record) return; desired = copy(value); sequence++; pending = !equal(desired, confirmed); emit(); if (save) return Promise.resolve().then(() => drain(false)); },
    save() { if (error) return Promise.resolve(snapshot()); return drain(true); },
    async retry({ overwrite = false } = {}) {
      if (disposed || !record || running) return running;
      const gen = generation;
      try {
        const remote = await read(); if (!alive(gen)) return snapshot();
        const fresh = select(remote);
        if (equal(fresh, desired)) { acknowledge(remote, sequence, desired); emit(); onSaved(copy(remote)); return snapshot(); }
        if (!equal(fresh, confirmed) && !overwrite) { record = copy(remote); conflict = true; error = '服务器内容已变化，草稿已保留。'; emit(); return snapshot(); }
        record = copy(remote); confirmed = copy(fresh); error = ''; conflict = false; pending = !equal(desired, confirmed); emit();
        return drain(true);
      } catch (failure) { if (alive(gen)) { error = failure.message || '重试失败，草稿已保留。'; if ([401, 403].includes(failure.status)) onAccessError(failure); emit(); } return snapshot(); }
    },
    async refreshVersion() {
      if (running) await running;
      if (disposed) return snapshot();
      const gen = generation, baseline = copy(confirmed);
      const remote = await read(); if (!alive(gen)) return snapshot();
      const fresh = select(remote); record = copy(remote);
      if (pending && !equal(fresh, baseline)) { conflict = true; error = '此模块已在其他位置更新，草稿已保留。'; }
      else { confirmed = copy(fresh); if (!pending) desired = copy(fresh); }
      emit(); return snapshot();
    },
    dispose() { disposed = true; generation++; record = confirmed = desired = undefined; running = null; pending = false; error = ''; conflict = false; },
  };
}
module.exports = { createHomeSaveController };
