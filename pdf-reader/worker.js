let ready;
self.onmessage = async ({ data: { id, fn, args } }) => {
  try {
    ready ||= import('./engine.js');
    const { api } = await ready;
    const r = api[fn](...args);
    const tr = r instanceof Uint8Array ? [r.buffer] : r && r.data instanceof Uint8ClampedArray ? [r.data.buffer] : [];
    self.postMessage({ id, r }, tr);
  } catch (e) { self.postMessage({ id, e: String(e?.message || e) }); }
};
