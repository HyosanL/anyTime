// 기능 잠금해제 코드 레지스트리 — 새 코드를 만들 때는 여기에 한 줄 추가한다.
//   key   : 기능 식별자(클라이언트 src/lib/featureCodes.js 와 같은 값)
//   field : config/secrets 에 저장되는 코드 필드
//   flag  : users/{uid} 에 서버만 쓰는 불리언(Rules allowlist 밖 → 클라이언트가 못 씀)
//   label : 사용자에게 보여줄 이름
export const FEATURES = {
  community: { key: 'community', field: 'communitySignupCode', flag: 'communityEnabled', label: '익명게시판' },
};

const norm = (v) => String(v ?? '').trim().toLowerCase();

// 입력 코드와 맞는 기능 키. 없으면 null. (기본 가입코드는 기능을 열지 않으므로 여기서 다루지 않는다.)
export function matchFeatureCode(secrets, rawCode) {
  const code = norm(rawCode);
  if (!code) return null;
  for (const f of Object.values(FEATURES)) {
    const configured = norm(secrets?.[f.field]);
    if (configured && code === configured) return f.key;
  }
  return null;
}

// 관리자 화면에서 넘어오는 kind → 저장 필드. 알 수 없으면(또는 'basic') 기본 가입코드.
export function codeFieldForKind(kind) {
  return FEATURES[kind]?.field ?? 'signupCode';
}
