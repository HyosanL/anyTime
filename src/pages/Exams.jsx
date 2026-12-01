import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { collection, query, where, orderBy, limit } from 'firebase/firestore';
import { getDocs } from '../lib/serverDocs';
import { db } from '../firebase';
import { useAuthContext } from '../contexts/AuthContext';
import { getCatalog } from '../lib/cache';
import { downloadExam, examExpiry } from '../lib/storage';
import { callFn } from '../lib/functions';
import ExamForm from '../components/ExamForm';
import PullToRefresh from '../components/PullToRefresh';
import BackButton from '../components/BackButton';
import '../styles/course.css';

// 파일 크기 표기(1.2MB 등)
function fmtSize(bytes) {
  if (!bytes && bytes !== 0) return '';
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.max(1, Math.round(kb))}KB`;
  return `${(kb / 1024).toFixed(1)}MB`;
}
// 만료일 표기(YYYY.MM.DD)
function fmtDate(d) {
  if (!d) return '';
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
}
// createdAt(Firestore Timestamp) → Date. storage.js의 examExpiry는 Date-호환 입력을 받는다.
function toDate(ts) {
  if (!ts) return null;
  return typeof ts.toDate === 'function' ? ts.toDate() : new Date(ts);
}
// examArchive 문서의 files는 embedded 배열({seq, objectKey, filename, fileSize, mimeType}) —
// 다운로드/표시용으로 {key,name,size,mime} 모양으로 맞춘다(storage.js의 옛 exam_file 조인 헬퍼 대체).
function filesOf(ex) {
  return [...(ex.files ?? [])]
    .sort((a, b) => (a.seq || 0) - (b.seq || 0))
    .map((f) => ({ key: f.objectKey, name: f.filename, size: f.fileSize, mime: f.mimeType }));
}

// callFn 실패 시 e.code(FunctionsErrorCode)를 그대로 status 로 넘겨받는다 — 옛 Pages
// Function 의 REST 상태 문자열(BAD_PASSWORD 등) 대신 Firebase HttpsError 코드로 분기.
const DEL_MSG = {
  'permission-denied': '비밀번호가 일치하지 않습니다.',
  'invalid-argument': '잘못된 요청입니다.',
  NOT_FOUND: '이미 삭제되었거나 없는 글입니다.',
  ERROR: '삭제 중 오류가 발생했습니다.',
};

// 화면7: 족보 (조회·다운로드는 로그인 사용자 / 작성·삭제는 게시글 비번)
export default function Exams() {
  const { courseCode } = useParams();
  const { cadet } = useAuthContext();
  const isAdmin = !!cadet?.isAdmin;
  const [courseName, setCourseName] = useState(courseCode);
  const [exams, setExams] = useState([]);
  const [loading, setLoading] = useState(true);
  const [slow, setSlow] = useState(false);   // 서버 응답이 느리거나 끊김
  const [showForm, setShowForm] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const [delTarget, setDelTarget] = useState(null);
  const [delPw, setDelPw] = useState('');
  const [delErr, setDelErr] = useState('');

  // silent: 당겨서 새로고침 때는 목록을 '불러오는 중…'으로 갈아치우지 않는다
  async function loadAll(silent = false) {
    if (!silent) setLoading(true);
    const catalog = await getCatalog().catch(() => null);
    const course = catalog?.courses?.find((c) => c.code === courseCode);
    if (course) setCourseName(course.name);

    // 비밀번호 해시는 애초에 이 컬렉션에 없다(_private/auth 서브문서로 분리) — '*' 금지 규칙이
    // Firestore 에선 서브컬렉션 분리로 이미 지켜진다. 삭제 UI 는 hasPassword 로만 분기.
    try {
      const snap = await getDocs(query(
        collection(db, 'examArchive'),
        where('courseCode', '==', courseCode),
        orderBy('createdAt', 'desc'),
        limit(100)
      ));
      setExams(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      setSlow(false);
    } catch {
      setSlow(true);
    }
    setLoading(false);
  }

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseCode]);

  async function download(file, fallbackName) {
    setBusyId(file.key);
    try {
      await downloadExam(file.key, file.name || fallbackName);
    } catch {
      alert('다운로드에 실패했습니다.');
    } finally {
      setBusyId(null);
    }
  }

  // 비번 없는(누구나 삭제 가능) 족보: 확인 후 바로 삭제
  async function deleteOpen(id) {
    if (!confirm('이 족보를 삭제할까요?')) return;
    const r = await callFn('deleteExam', { id, postPassword: '' });
    if (r.ok && r.data?.deleted) { setExams((prev) => prev.filter((e) => e.id !== id)); return; }
    alert(DEL_MSG[r.ok ? 'NOT_FOUND' : r.status] || DEL_MSG.ERROR);
  }

  async function confirmDelete() {
    setDelErr('');
    const r = await callFn('deleteExam', { id: delTarget, postPassword: delPw });
    if (r.ok && r.data?.deleted) {
      setExams((prev) => prev.filter((e) => e.id !== delTarget));
      setDelTarget(null);
      setDelPw('');
      return;
    }
    setDelErr(DEL_MSG[r.ok ? 'NOT_FOUND' : r.status] || DEL_MSG.ERROR);
  }

  return (
    <PullToRefresh className="page" onRefresh={() => loadAll(true)}>
      <header className="page-header">
        <BackButton fallback="/search" />
        <h2>{courseName} 족보</h2>
      </header>

      <div className="rev-actions">
        <button className={`btn-block ${showForm ? 'btn-remove' : 'btn-add'}`} onClick={() => setShowForm((v) => !v)}>
          {showForm ? '닫기' : '＋ 족보 올리기'}
        </button>
      </div>

      {showForm && (
        <ExamForm
          courseCode={courseCode}
          onDone={() => {
            setShowForm(false);
            loadAll();
          }}
        />
      )}

      <ul className="rev-list">
        {loading ? (
          <li className="muted center">불러오는 중…</li>
        ) : slow && exams.length === 0 ? (
          <li className="empty">연결이 느리거나 끊겨 족보를 못 불러왔어요. 화면을 아래로 당겨 다시 시도해 주세요.</li>
        ) : exams.length === 0 ? (
          <li className="empty">
            아직 올라온 족보가 없습니다.
          </li>
        ) : (
          exams.map((ex) => {
            const files = filesOf(ex);
            const expiry = examExpiry(toDate(ex.createdAt));
            return (
            <li key={ex.id} className="rev-card exam-card">
              <div className="rev-card-top">
                <strong>{ex.title}</strong>
                <span className="tag tag-accent">{ex.examType ?? '기타'}</span>
              </div>
              <p className="exam-meta">
                {ex.srcYear ? `${ex.srcYear}-${ex.srcTerm ?? '?'}학기 출처` : '출처 미상'}
              </p>
              {ex.description && <p className="rev-comment">{ex.description}</p>}

              <ul className="exam-files">
                {files.length === 0 && <li className="exam-file-row muted">첨부파일 없음</li>}
                {files.map((f, i) => (
                  <li key={f.key || i} className="exam-file-row">
                    <span className="exam-file-info">
                      <span className="exam-file-name" title={f.name || ex.title}>{f.name || `첨부 ${i + 1}`}</span>
                      {f.size ? <span className="exam-file-size">{fmtSize(f.size)}</span> : null}
                    </span>
                    <button
                      className="btn-add btn-sm"
                      onClick={() => download(f, ex.title)}
                      disabled={busyId === f.key}
                    >
                      {busyId === f.key ? '…' : '받기'}
                    </button>
                  </li>
                ))}
              </ul>

              {expiry && (
                <p className="exam-expire">
                  만료 {fmtDate(expiry)}
                </p>
              )}

              <div className="rev-card-bottom exam-card-bottom">
                {ex.hasPassword && !isAdmin ? (
                  delTarget === ex.id ? (
                    <span className="rev-del">
                      <input
                        type="password"
                        value={delPw}
                        onChange={(e) => setDelPw(e.target.value)}
                        placeholder="게시글 비번"
                      />
                      <button className="btn-add btn-sm" onClick={confirmDelete}>확인</button>
                      <button className="btn-remove btn-sm" onClick={() => { setDelTarget(null); setDelPw(''); setDelErr(''); }}>취소</button>
                    </span>
                  ) : (
                    <button className="rev-del-btn" onClick={() => { setDelTarget(ex.id); setDelErr(''); }}>삭제</button>
                  )
                ) : (
                  <button className="rev-del-btn" onClick={() => deleteOpen(ex.id)}>삭제</button>
                )}
              </div>
              {delTarget === ex.id && delErr && <p className="error-msg">{delErr}</p>}
            </li>
            );
          })
        )}
      </ul>
    </PullToRefresh>
  );
}
