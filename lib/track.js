const ENDPOINT = 'https://fakelive.krisfun.com/v1/site/hit';
const LIVE_HOST = 'moonhowl.krisfun.com';
const ALLOWED_PROPS = new Set(['players', 'position']);

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) =>
    (+c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+c / 4)))).toString(16));
}

function send(type, extra) {
  const { hostname, pathname } = window.location;
  if (hostname !== LIVE_HOST) {
    if (hostname === 'localhost' || hostname === '127.0.0.1') console.info('[track]', type, extra);
    return;
  }
  try {
    // 只发路径，不发 # 后面的内容：座位链接里含身份。
    const hit = { t: type, id: uuid(), p: pathname, l: document.documentElement.lang, ...extra };
    hit.z = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (document.referrer) hit.r = new URL(document.referrer).hostname;
    navigator.sendBeacon(ENDPOINT, JSON.stringify(hit));
  } catch {
    // 统计失败不影响发牌
  }
}

export function trackView(isPlayer) {
  send('view', { pt: isPlayer ? 'player' : 'host' });
}

/** 只传人数和按钮位置，绝不传角色、座位链接或名字。 */
export function track(name, props = {}) {
  const d = Object.fromEntries(Object.entries(props).filter(([key]) => ALLOWED_PROPS.has(key)));
  send('event', { n: `moonhowl_${name}`, d });
}
