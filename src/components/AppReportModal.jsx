import { useState } from 'react';
import { submitAppReport as submitReport } from '../lib/feedback';
import '../styles/correction.css';

export default function AppReportModal({ onClose }) {
  const [text, setText] = useState('');
  const [notifyReply, setNotifyReply] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState('');

  async function submit() {
    const t = text.trim();
    if (t.length < 5) return setErr('무엇이 문제였는지 5자 이상 적어주세요.');
    setBusy(true); setErr('');
    const r = await submitReport({ text: t, notifyReply });
    setBusy(false);
    if (!r.ok) return setErr(r.message || '제출에 실패했습니다.');
    setDone(true);
  }

  return (
    <div className="cor-overlay" onClick={onClose}>
      <div className="cor-modal" onClick={(e) => e.stopPropagation()}>
        <div className="cor-head">
          <b>앱 문제 리포트</b>
          <button className="cor-x" onClick={onClose} aria-label="닫기">✕</button>
        </div>

        {done ? (
          <div className="cor-done">
            <p>접수되었습니다. 검토 후 반영됩니다. 감사합니다!</p>
            <p className="cor-hint">답변·추가 질문은 ‘내 피드백’ 화면에서 이어집니다.</p>
            <button className="btn-add btn-block" onClick={onClose}>닫기</button>
          </div>
        ) : (
          <>
            <label className="field"><span className="field-label">무엇이 문제였나요?</span>
              <textarea
                rows={4}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="예: 시간표에 강의를 추가했는데 저장이 안 돼요."
                maxLength={500}
              />
            </label>
            <p className="cor-hint">운영자가 오류 해결을 위해 내용을 확인합니다. 이름·비밀번호·인증 코드와 내부 자료는 적지 마세요. 답변 뒤 15일, 미답변 시 90일이 지나면 월간 정리 대상입니다. 추가 대화가 있으면 마지막 대화 15일 뒤부터 매일 정리 대상입니다.</p>
            <label><input type="checkbox" checked={notifyReply} disabled={busy} onChange={e => setNotifyReply(e.target.checked)} />
              [선택] 답변 알림에 동의합니다. 이미 구독한 기기의 푸시 주소로 만든 식별자를 문의에 연결해 정리할 때까지 보관합니다. 알림 설정에서 끌 수 있으며 거부해도 내 피드백에서 확인할 수 있습니다.
            </label>
            {err && <p className="error-msg">{err}</p>}
            <button className="btn-add btn-block" disabled={busy} onClick={submit}>{busy ? '제출 중…' : '제출하기'}</button>

          </>
        )}
      </div>
    </div>
  );
}
