import { createHash } from 'node:crypto';

// 구독 문서 ID = sha256(endpoint). endpoint 자체가 추측 불가능한 capability URL 이라 salt 는 필요 없다.
export function subscriptionId(endpoint) {
  return createHash('sha256').update(endpoint).digest('hex');
}

// 알려진 푸시 서비스(FCM·Mozilla·Apple·Windows)만 받는다. 임의의 https 주소를 받으면
// 푸시 발송 워커가 공격자가 정한 주소로 요청을 쏘게 된다.
const PUSH_HOST = /^https:\/\/([a-z0-9-]+\.)*(googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)\//;
// 네이티브 앱은 'fcm:<등록 토큰>' — FCM 으로만 보내므로 임의 주소가 될 수 없다.
const FCM_TOKEN = /^fcm:[A-Za-z0-9:_-]{30,1000}$/;
export function isPushEndpoint(endpoint) {
  return typeof endpoint === 'string' && endpoint.length <= 1024
    && (PUSH_HOST.test(endpoint) || FCM_TOKEN.test(endpoint));
}

// 지금(Asia/Seoul)의 '주간 분값' — 월요일 00:00 = 0 … 일요일 23:59 = 10079. 한국은 DST 가 없어 UTC+9 고정.
export function seoulMinuteOfWeek(now = new Date()) {
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const isoDay = kst.getUTCDay() === 0 ? 7 : kst.getUTCDay();
  return (isoDay - 1) * 1440 + kst.getUTCHours() * 60 + kst.getUTCMinutes();
}
