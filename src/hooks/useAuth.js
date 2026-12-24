import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { logout as authLogout } from '../lib/auth';
import { isNative } from '../lib/native';
import { withDeadline } from '../lib/serverDocs';
import { fetchBootInfo, BOOT_DEFAULTS } from '../lib/appInfo';
import { noteCatalogVersion, clearScheduleSnapshots } from '../lib/cache';
import { forgetReads, snapshot, restore } from '../lib/scheduleReads';

// 프로필도 인증 상태 확인 후 같은 로그인에서만 읽는다.
const CADET_CACHE = 'anytime:cadetCache';

function readCadetCache() {
  try {
    const raw = localStorage.getItem(CADET_CACHE);
    return raw ? restore(auth.currentUser, JSON.parse(raw))[0] ?? null : null;
  } catch {
    return null;
  }
}

function writeCadetCache(c) {
  try {
    if (c) localStorage.setItem(CADET_CACHE, JSON.stringify(snapshot(auth.currentUser, [c])));
    else localStorage.removeItem(CADET_CACHE);
  } catch {
    /* ignore */
  }
}

const BOOT_RECHECK_MS = 10 * 60 * 1000;

// 세션(Firebase Auth) + 본인 cadet 프로필(/users/{uid})을 추적한다.
// cadet 문서는 Firestore Rules 로 본인 것만 읽힌다. 가입 직후엔 signup Cloud
// Function 이 만들어 둔다.
//
// 성능: onAuthStateChanged 는 로컬에 캐시된 인증 상태로 즉시(네트워크 왕복 없이)
//       한 번 불리므로, 첫 콜백에서 loading 을 바로 해제해 홈(시간표)을 그린다.
//       프로필/지오 상태는 화면을 막지 않고 백그라운드로 병렬 조회한다.
export function useAuth() {
  // Firebase 의 session 은 Supabase Session 과 달리 auth.currentUser(User) 그
  // 자체다 — .user 로 한 겹 더 감싸여 있지 않다(session.uid, session.email 등).
  const [session, setSession] = useState(null);
  const [cadet, setCadet] = useState(null);
  const [geo, setGeo] = useState({ expired: false, daysLeft: null }); // 지오펜싱 재인증 상태
  // 서버 설정(게시판 활성화·강의평 자격일수). 부팅 정보 한 번으로 받아 전 화면이 나눠 쓴다
  // → 홈·게시판·메모가 각자 부르던 board_enabled()·get_review_min_days() RPC 가 사라진다.
  const [settings, setSettings] = useState(BOOT_DEFAULTS);
  const [loading, setLoading] = useState(true);

  const profileRequest = useRef(null);
  const checkedAt = useRef(0);
  const fetchCadet = useCallback(async (user, mode = 'normal') => {
    if (!user || auth.currentUser !== user) return;
    const uid = user.uid;
    const login = user.metadata?.lastSignInTime;
    const previous = profileRequest.current;
    if (mode !== 'replace' && previous?.user === user && previous.login === login) {
      if (mode === 'online') previous.reconnect = true;
      return;
    }
    const request = { user, login };
    profileRequest.current = request;
    const valid = () => profileRequest.current === request && auth.currentUser === user &&
      user.metadata?.lastSignInTime === login;
    let snap, boot;
    try {
      [snap, boot] = await Promise.all([
        withDeadline(getDoc(doc(db, 'users', uid))),
        fetchBootInfo(),
      ]);
      if (!valid()) return;
    } catch (error) {
      if (!valid()) return;
      if (!['permission-denied', 'unauthenticated'].includes(error.code)) throw error;
      snap = { exists: () => false };
    } finally {
      if (profileRequest.current === request) {
        profileRequest.current = null;
        // 네트워크가 복구되기 직전 시작한 조회가 캐시나 오류로 끝난 경우만 한 번 재시도한다.
        if (request.reconnect && (!snap || snap.metadata?.fromCache || boot === BOOT_DEFAULTS)
            && document.visibilityState === 'visible') {
          queueMicrotask(() => {
            if (!profileRequest.current && auth.currentUser === user && user.metadata?.lastSignInTime === login) {
              void fetchCadet(user).catch(() => {});
            }
          });
        }
      }
    }
    // 오프라인 SDK 캐시로 프로필 보관 기간이나 권한을 갱신하지 않는다.
    if (snap.metadata?.fromCache) return;
    const data = snap.exists() ? { id: uid, ...snap.data() } : null;
    if (!data) {
      forgetReads();
      void clearScheduleSnapshots();
      checkedAt.current = 0;
      setCadet(null);
      writeCadetCache(null);
      setGeo({ expired: true, daysLeft: 0 });
      return;
    }
    setCadet(data);
    writeCadetCache(data);
    if (boot !== BOOT_DEFAULTS) {
      checkedAt.current = Date.now();
      setSettings(boot);
    }
    // 같은 응답에 실려 온 카탈로그 버전. 기기 캐시와 다르면 여기서 재동기화가 걸리고
    // 열려 있는 화면은 subscribeCatalog 로 갱신된다(관리자 대규모 수정의 자동 반영).
    noteCatalogVersion(boot.catalogVersion);
    const validDays = boot.geoValidDays;
    const gv = data?.geoVerifiedAt; // Firestore Timestamp(.toMillis()) — ISO 문자열이던 옛 필드와 다름
    if (gv) {
      const expiresAt = gv.toMillis() + validDays * 86400000;
      const daysLeft = Math.ceil((expiresAt - Date.now()) / 86400000);
      if (daysLeft <= 0) { forgetReads(); void clearScheduleSnapshots(); }
      if (daysLeft <= 0 || boot !== BOOT_DEFAULTS) setGeo({ expired: daysLeft <= 0, daysLeft });
    } else if (boot !== BOOT_DEFAULTS) {
      setGeo({ expired: false, daysLeft: validDays });
    }
  }, []);

  useEffect(() => {
    let active = true;

    let previousLogin;
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (!active) return;
      forgetReads();
      profileRequest.current = null;
      checkedAt.current = 0;
      const login = user && JSON.stringify([user.uid, user.metadata?.lastSignInTime]);
      if (previousLogin && login && previousLogin !== login) void clearScheduleSnapshots();
      previousLogin = login;
      setCadet(user ? readCadetCache() : null);
      setGeo({ expired: false, daysLeft: null });
      setSettings(BOOT_DEFAULTS);
      setSession(user);
      setLoading(false); // 로컬 인증 상태는 즉시 확인 → 화면을 막지 않는다
      if (user) fetchCadet(user).catch(() => {});
      else { writeCadetCache(null); void clearScheduleSnapshots(); }
    });

    return () => {
      active = false;
      profileRequest.current = null;
      unsubscribe();
    };
  }, [fetchCadet]);

  // 복귀 시 회원 상태와 설정을 함께 확인한다. 연결 실패는 성공으로 기록하지 않는다.
  useEffect(() => {
    if (!session) return undefined;
    let reconnect = false;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const age = Date.now() - checkedAt.current;
      if (!reconnect && checkedAt.current && age >= 0 && age < BOOT_RECHECK_MS) return;
      void fetchCadet(session, reconnect ? 'online' : 'normal').catch(() => {});
      reconnect = false;
    };
    const onOnline = () => { reconnect = true; onVisible(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [session, fetchCadet]);

  const refreshCadet = useCallback(async () => {
    if (session) await fetchCadet(session, 'replace');
  }, [session, fetchCadet]);

  const logout = useCallback(async () => {
    forgetReads();
    profileRequest.current = null;
    await authLogout();
    if (auth.currentUser) return;
    setCadet(null);
    writeCadetCache(null);
  }, []);

  // 값 정체성을 데이터가 바뀔 때만 갱신 → 배경 geo/cadet 갱신 한 번에 모든 컨텍스트
  // 소비자(현재 페이지 전체)가 리렌더되던 것을 막는다.
  return useMemo(
    () => ({ session, cadet, geo, settings, loading, refreshCadet, logout }),
    [session, cadet, geo, settings, loading, refreshCadet, logout]
  );
}
