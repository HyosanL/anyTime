import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { signup, login, getPosition, normalizeCode, CODE_INPUT_PROPS } from '../lib/auth';
import LocationChoice from '../components/LocationChoice';
import LocationHelp from '../components/LocationHelp';
import Turnstile from '../components/Turnstile';

const STATUS_MSG = {
  INVALID_CODE: '가입코드가 올바르지 않습니다.',
  OUT_OF_AREA: '캠퍼스 범위 밖입니다. 위치 권한을 켜고 교내에서 다시 시도하세요.',
  USERNAME_TAKEN: '이미 사용 중인 아이디입니다.',
  WEAK_PASSWORD: '비밀번호는 8자 이상이어야 합니다.',
  BAD_REQUEST: '입력값을 확인하세요. (아이디는 영문/숫자 3~20자)',
  GEO_NOT_CONFIGURED: '위치 설정이 아직 되어 있지 않아 가입할 수 없어요. 관리자에게 문의해 주세요.',
  TURNSTILE: '자동가입 방지 확인에 실패했어요. 잠시 후 다시 시도해 주세요.',
  ERROR: '가입 처리 중 오류가 발생했습니다. 잠시 후 다시 시도하세요.',
};

export default function Onboarding() {
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [geoFailed, setGeoFailed] = useState(false); // 위치 실패 → 권한 안내 링크 노출
  const [showGeoHelp, setShowGeoHelp] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [tsToken, setTsToken] = useState('');

  function resetTurnstile() {
    setTsToken('');
    try { window.turnstile?.reset(); } catch { /* 위젯 없음 */ }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!accepted || submitting) return;
    setError('');
    setGeoFailed(false);
    setSubmitting(true);
    try {
      // 위치 권한 → 좌표 (지오펜싱 필수)
      setStatus('위치 확인 중… (권한 요청에 응답해 주세요)');
      const { lat, lng, error: geoErr } = await getPosition();
      if (lat == null || lng == null) {
        setGeoFailed(true);
        setError(
          geoErr === 'DENIED'
            ? '위치 권한이 거부되어 있어 확인할 수 없어요. 아래 방법대로 권한을 켠 뒤 다시 시도해주세요.'
            : '위치를 확인하지 못했어요. 기기의 위치(GPS)를 켜고 다시 시도해주세요.'
        );
        return;
      }

      setStatus('가입 처리 중…');
      const res = await signup({ username, password, code, lat, lng, turnstileToken: tsToken });
      if (res.status !== 'OK') {
        setError(STATUS_MSG[res.status] || STATUS_MSG.ERROR);
        resetTurnstile(); // 토큰은 1회용 — 재시도용으로 위젯을 새로 푼다
        return;
      }

      // 가입 성공 → 곧바로 로그인 → 홈
      setStatus('가입 완료, 로그인 중…');
      await login(username, password);
      navigate('/', { replace: true });
    } catch (err) {
      setError(err.message || STATUS_MSG.ERROR);
    } finally {
      setAccepted(false);
      setSubmitting(false);
      setStatus('');
    }
  }

  return (
    <div className="onboarding">
      <div className="onboarding-header">
        <span className="onboarding-logo">애</span>
        <h1 className="onboarding-title">애타</h1>
        <p className="onboarding-subtitle">공군사관학교 강의정보 공유</p>
      </div>

      <form onSubmit={handleSubmit} className="card auth-card onboarding-form">
        <label className="field">
          <span className="field-label">아이디</span>
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="영문/숫자 3~20자"
            autoCapitalize="none"
            autoComplete="username"
            required
          />
        </label>

        <label className="field">
          <span className="field-label">비밀번호</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="8자 이상"
            autoComplete="new-password"
            minLength={8}
            required
          />
        </label>

        <label className="field">
          <span className="field-label">가입코드</span>
          <input
            type="text"
            value={code}
            onChange={(e) => setCode(normalizeCode(e.target.value))}
            placeholder="발급받은 코드"
            {...CODE_INPUT_PROPS}
            required
          />
        </label>

        <p>계정 생성·인증에 아이디와 비밀번호를 사용하고 가입 코드는 자격 확인에 사용합니다. 아이디와 인증 정보는 탈퇴 또는 장기 미인증 정리까지 유지합니다. 입력하지 않으면 가입할 수 없습니다. 자동 가입 방지 과정에서 Cloudflare가 IP 주소와 기기 정보를 처리할 수 있습니다.</p>
        <LocationChoice checked={accepted} disabled={submitting} onChange={setAccepted} />
        <Turnstile onToken={setTsToken} />

        <div className="auth-actions">
          {status && <p className="status-msg">{status}</p>}
          {error && <p className="error-msg">{error}</p>}
          {geoFailed && (
            <button type="button" className="link-btn" onClick={() => setShowGeoHelp(true)}>
              위치 권한 켜는 방법 보기
            </button>
          )}

          <button type="submit" className="btn-add btn-block btn-lg" disabled={submitting || !accepted}>
            {submitting ? '진행 중…' : '가입하기'}
          </button>
        </div>
      </form>
      <p className="auth-switch"><a href="/privacy">개인정보 처리방침</a> · <a href="/support">지원 및 계정 삭제</a></p>

      {showGeoHelp && <LocationHelp onClose={() => setShowGeoHelp(false)} />}

      <p className="auth-switch">
        이미 계정이 있나요? <Link to="/login">로그인</Link>
      </p>
    </div>
  );
}
