const hits = new Map();
// Returns false when `key` has used up `max` actions within `ms`.
function allow(key, max, ms) {
  const now = Date.now();
  let h = hits.get(key);
  if (!h || now > h.reset) hits.set(key, (h = { n: 0, reset: now + ms }));
  return ++h.n <= max;
}
setInterval(() => {
  for (const [k, h] of hits) if (Date.now() > h.reset) hits.delete(k);
}, 60000).unref();
module.exports = { allow };
