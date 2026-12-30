/**
 * نسخ محلية من أغلفة البطاقات، بعرض 710 بكسل بصيغة webp، كانت تُحمَّل من
 * استضافة صور خارجية بطيئة. المفتاح هو الرابط الأصلي كما يصل من قاعدة البيانات،
 * والقيمة مسار محلي داخل public. أي رابط غير مذكور هنا يبقى كما هو.
 */
const LOCAL_CARD_ART: Record<string, string> = {
  'https://iili.io/nkAxAGf.jpg': '/cards/assassins-creed-syndicate-2015.webp',
  'https://iili.io/ngNP2Js.jpg': '/cards/bioshock-infinite-2013.webp',
  'https://iili.io/ngNLCsp.webp': '/cards/bioshock-infinite-2013-mvy477iq.webp',
  'https://iili.io/ngNZWWx.jpg': '/cards/bioshock-infinite-2013-mvy47upx.webp',
  'https://iili.io/nkTVRn4.webp': '/cards/assassins-creed-syndicate-2015-mvnmxv6o.webp',
  'https://iili.io/nksZCWN.jpg': '/cards/life-is-strange-2015.webp',
}

export function localCardArt(url?: string | null): string | undefined {
  if (!url) return undefined
  return LOCAL_CARD_ART[url]
}

const LOCAL_AVATARS: Record<string, string> = {
  'https://lh3.googleusercontent.com/a/ACg8ocLt5gzMs5Gt-m21m0egXDgbcmgtpmZtYHNi96woxu9isbJI9IY=s96-c':
    '/avatars/author-default.webp',
}

/** صورة كاتب محلية بدل الاستضافة الخارجية، مع الرجوع للرابط الأصلي عند غيابها. */
export function localAvatar(url?: string | null): string | undefined {
  if (!url) return undefined
  return LOCAL_AVATARS[url]
}
