// Browser push without payloads: the service worker wakes, then reads the trade from /api/state.
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const text = s => new TextEncoder().encode(s);

// Only real push services, so this endpoint can't be used to make requests elsewhere.
const HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /\.notify\.windows\.com$/];
export function validEndpoint(u) {
  try { const x = new URL(u); return u.length < 1000 && x.protocol === 'https:' && !x.port && HOSTS.some(h => h.test(x.hostname)); } catch { return false; }
}

export async function newKeys() {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return { pub: b64(await crypto.subtle.exportKey('raw', k.publicKey)), jwk: await crypto.subtle.exportKey('jwk', k.privateKey) };
}

export async function push(endpoint, keys, site) {
  const key = await crypto.subtle.importKey('jwk', keys.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64(text('{"typ":"JWT","alg":"ES256"}'));
  const body = b64(text(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: site })));
  const sig = b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, text(`${head}.${body}`)));
  const r = await fetch(endpoint, { method: 'POST', headers: { ttl: '7200', urgency: 'high', authorization: `vapid t=${head}.${body}.${sig}, k=${keys.pub}` }, signal: AbortSignal.timeout(8000) });
  return r.status;
}

export const SERVICE_WORKER = `
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(clients.claim()));
self.addEventListener('push', e => e.waitUntil((async () => {
  let title = 'First Bell', body = 'Today\\'s trade is ready.';
  try {
    const s = await self.registration.pushManager.getSubscription(), h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s.endpoint));
    const m = await (await fetch('/api/inbox?id=' + [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join(''))).json();
    if (m.title) return self.registration.showNotification(m.title, { body: m.body, icon: '/icon.png', tag: m.title });
  } catch {}
  try {
    const p = (await (await fetch('/api/state')).json()).pick, side = p.call ? 'call' : 'put';
    if (p.mode === 'go') { title = p.sym + ' $' + p.strike + ' ' + side; title = 'Buy signal: ' + title; body = 'Passed all 4 chart checks. Near $' + p.ask.toFixed(2) + '. Unproven, so paper trade it. Tap for the plan.'; }
    if (p.swings.some(s => s.long)) body += ' Plus a rare long-term setup.';
  } catch {}
  await self.registration.showNotification(title, { body, icon: '/icon.png', tag: 'trade' });
})()));
self.addEventListener('notificationclick', e => { e.notification.close(); e.waitUntil(clients.openWindow('/')); });
`;
export const MANIFEST = { name: 'First Bell', short_name: 'First Bell', start_url: '/', display: 'standalone', background_color: '#ffd23f', theme_color: '#ffd23f', icons: [{ src: '/icon.png', sizes: '192x192', type: 'image/png' }] };
