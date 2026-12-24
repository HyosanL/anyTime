import { onCall } from 'firebase-functions/v2/https';
import { requireLive } from './lib/geoGate.js';

// Pages 의 파일 서빙이 요청자 토큰으로 부른다(functions/lib/member-read.js). 서버 간 호출이라
// App Check 토큰이 없으므로 enforceAppCheck 를 켜지 않는다.
export const checkAccount = onCall({ enforceAppCheck: false }, async (request) => {
  await requireLive(request);
  return { status: 'OK' };
});
