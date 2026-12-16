// Byte ranges for video files: the static asset server answers every request with 200 and the whole file, but
// Safari on iOS needs 206 Partial Content to play video. Only *.mp4 / *.webm / *.m4v are handled here.
import SIZES from './video-sizes.js';
const VIDEO = /\.(mp4|m4v|webm)$/i;
export async function onRequest(ctx) {
  const req = ctx.request, url = new URL(req.url);
  if (!VIDEO.test(url.pathname) || (req.method !== 'GET' && req.method !== 'HEAD')) return ctx.next();
  const res = await ctx.env.ASSETS.fetch(new Request(url.toString(), { method: 'GET' }));
  if (res.status !== 200) return res;
  // the asset response carries no Content-Length, so sizes come from a table written at build time
  let body = res.body, size = SIZES[decodeURIComponent(url.pathname)] || +res.headers.get('Content-Length') || 0;
  if (!size) { const buf = await res.arrayBuffer(); size = buf.byteLength; body = new Response(buf).body; }
  const h = new Headers(res.headers); h.set('Accept-Ranges', 'bytes');
  const range = req.headers.get('Range');
  const m = range && /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (!m || !size || (m[1] === '' && m[2] === '')) return new Response(req.method === 'HEAD' ? null : body, { status: 200, headers: h });
  let start, end;
  if (m[1] === '') { start = Math.max(0, size - +m[2]); end = size - 1; }
  else { start = +m[1]; end = m[2] === '' ? size - 1 : Math.min(+m[2], size - 1); }
  if (start > end || start >= size) { h.set('Content-Range', `bytes */${size}`); h.delete('Content-Length'); return new Response(null, { status: 416, headers: h }); }
  h.set('Content-Range', `bytes ${start}-${end}/${size}`); h.set('Content-Length', String(end - start + 1));
  if (req.method === 'HEAD') return new Response(null, { status: 206, headers: h });
  // pass through only the requested bytes, without buffering the whole file
  let pos = 0;
  const cut = new TransformStream({
    transform(chunk, ctl) {
      const a = pos, b = pos + chunk.byteLength; pos = b;
      if (b <= start || a > end) return;
      ctl.enqueue(chunk.subarray(Math.max(0, start - a), Math.min(chunk.byteLength, end + 1 - a)));
    }
  });
  return new Response(body.pipeThrough(cut), { status: 206, headers: h });
}
