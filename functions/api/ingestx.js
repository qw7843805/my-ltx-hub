// TEMPORARY: one-off snapshot collector for the 2026-12-28 original-catalog mirror.
// Remove after the single ingest completes.
const KEY = 'ltxsnap-20261228-9f3a81';
const KV_KEY = 'ingest:ltx_snapshot';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '600',
};

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const url = new URL(request.url);
  if (url.searchParams.get('key') !== KEY) return new Response('forbidden', { status: 403, headers: cors });
  if (request.method === 'POST') {
    const text = await request.text();
    await env.LTX_KV.put(KV_KEY, text);
    return Response.json({ ok: true, len: text.length, head: text.slice(0, 80) }, { headers: cors });
  }
  if (request.method === 'GET') {
    const text = await env.LTX_KV.get(KV_KEY);
    if (!text) return new Response('not found', { status: 404, headers: cors });
    return new Response(text, { headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });
  }
  return new Response('method not allowed', { status: 405, headers: cors });
}
