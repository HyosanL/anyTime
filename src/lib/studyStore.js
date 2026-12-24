// 시험시간표 읽기. 읽기는 서버 우선, 실패하면 이 기기에 남긴 사본.
import { collection, query, where } from 'firebase/firestore';
import { snapshot, restore } from './scheduleReads';
import { auth, db } from '../firebase';
import { getDocs } from './serverDocs';

function savedRows(user, key) {
  try { return restore(user, JSON.parse(localStorage.getItem(key))); }
  catch { return []; }
}
const denied = e => ['permission-denied','unauthenticated'].includes(e.code);
let recent;

async function listShared(name, isAdmin, ...filters) {
  const user = auth.currentUser;
  const login = user?.metadata?.lastSignInTime;
  const current = () => !!user && auth.currentUser === user && user.metadata?.lastSignInTime === login;
  const key = 'anytime:study:' + name;
  try {
    // 일반 사용자는 규칙상 published 조건이 있어야 목록을 읽을 수 있다.
    const ref = collection(db, name);
    const snap = await getDocs(isAdmin ? ref : query(ref, where('published', '==', true), ...filters));
    const rows = snap.docs.map((d) => { const { updatedAt, ...data } = d.data(); return data; });
    if (!current()) throw Error('세션이 변경되었습니다.');
    if (!isAdmin) {
      try { localStorage.setItem(key, JSON.stringify(snapshot(user, rows))); } catch { /* 저장 공간 부족 */ }
    }
    return rows;
  } catch (e) {
    if (isAdmin || !current()) throw e;
    if (denied(e)) {
      if (recent?.user === user) recent = null;
      localStorage.removeItem(key);
      throw e;
    }
    const cached = savedRows(user, key);
    if (cached.length) return cached;
    throw e;
  }
}

export const listExams = (isAdmin = false) =>
  // 일반 사용자는 올해·작년 것만 — 지난 시험표가 쌓여도 읽기가 늘지 않게.
  listShared('examSchedules', isAdmin, where('year', 'in', [new Date().getFullYear(), new Date().getFullYear() - 1])).then((r) => r.sort((a, b) => (b.year * 10 + b.term) - (a.year * 10 + a.term)));

// 홈이 서버를 기다리지 않고 바로 그리는 저장본(일반 시간표와 같은 방식).
export function readStudyCache(uid) {
  const user = auth.currentUser;
  if (user?.uid !== uid) return { exams:[] };
  return { exams:savedRows(user, 'anytime:study:examSchedules') };
}

// 홈과 위젯은 같은 로그인에서 같은 요청을 공유한다. 관리자 자료는 이 경로에 섞지 않는다.
export function memberStudy(user) {
  if (!user || user !== auth.currentUser) return Promise.reject(Error('로그인이 필요합니다.'));
  const login = user.metadata?.lastSignInTime;
  const age = Date.now() - recent?.time;
  if (recent?.user === user && recent.login === login &&
      (recent.pending || (age >= 0 && age < 120000))) return recent.promise;
  const entry = { user, login, pending:true };
  entry.promise = listExams().then((exams) => {
    if (auth.currentUser !== user || user.metadata?.lastSignInTime !== login) throw Error('세션이 변경되었습니다.');
    entry.time = Date.now();
    return { exams:exams.filter(e => e.published) };
  }).finally(() => { entry.pending = false; });
  recent = entry;
  return entry.promise;
}
