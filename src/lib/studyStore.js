// 이수과정·시험시간표 읽기/쓰기. 읽기는 서버 우선, 실패하면 이 기기에 남긴 사본.
import { collection, doc, getDoc, query, setDoc, where } from 'firebase/firestore';
import { db } from '../firebase';
import { getDocs, withDeadline } from './serverDocs';

async function listShared(name, isAdmin, ...filters) {
  const key = `study:${name}`;
  try {
    // 일반 사용자는 규칙상 published 조건이 있어야 목록을 읽을 수 있다.
    const ref = collection(db, name);
    const snap = await getDocs(isAdmin ? ref : query(ref, where('published', '==', true), ...filters));
    const rows = snap.docs.map((d) => { const { updatedAt, ...data } = d.data(); return data; });
    try { localStorage.setItem(key, JSON.stringify(rows)); } catch { /* 저장 공간 부족은 무시 */ }
    return rows;
  } catch (e) {
    const cached = localStorage.getItem(key);
    if (cached) return JSON.parse(cached);
    throw e;
  }
}

export const listCurricula = (isAdmin = false) =>
  listShared('curricula', isAdmin).then((r) => r.sort((a, b) => a.cohort - b.cohort));
export const listExams = (isAdmin = false) =>
  // 일반 사용자는 올해·작년 것만 — 지난 시험표가 쌓여도 읽기가 늘지 않게.
  listShared('examSchedules', isAdmin, where('year', 'in', [new Date().getFullYear(), new Date().getFullYear() - 1])).then((r) => r.sort((a, b) => (b.year * 10 + b.term) - (a.year * 10 + a.term)));

const stateRef = (uid) => doc(db, 'users', uid, 'curriculum', 'state');
const stateKey = (uid) => `study:state:${uid}`;
const readStateCache = (uid) => JSON.parse(localStorage.getItem(stateKey(uid)) || 'null');

export async function loadState(uid) {
  try {
    const snap = await withDeadline(getDoc(stateRef(uid)));
    const state = snap.exists() ? snap.data() : null;
    localStorage.setItem(stateKey(uid), JSON.stringify(state));
    return state;
  } catch (e) {
    // 사본도 없으면 '설정 전'으로 넘기지 않는다 — 새로 저장하면 서버 기록을 덮어쓴다.
    if (localStorage.getItem(stateKey(uid)) === null) throw e;
    return readStateCache(uid);
  }
}

// 홈이 서버를 기다리지 않고 바로 그리는 저장본(일반 시간표와 같은 방식).
export function readStudyCache(uid) {
  const read = (key) => JSON.parse(localStorage.getItem(key) || 'null');
  return { exams: read('study:examSchedules') ?? [], curricula: read('study:curricula') ?? [], state: read(stateKey(uid)) };
}

export function saveState(uid, state) {
  localStorage.setItem(stateKey(uid), JSON.stringify(state));
  return setDoc(stateRef(uid), state);
}
