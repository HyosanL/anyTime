// 기능 잠금해제 코드 — 서버 firebase/functions/src/lib/featureCodes.js 의 FEATURES 와 key 를 맞춘다.
// 새 코드를 만들 때: 서버 레지스트리에 한 줄 + 여기에 한 줄.
//   key   : 서버가 돌려주는 feature 값
//   flag  : users 문서의 잠금해제 불리언
//   label : 사용자에게 보여줄 기능 이름
//   unlocked : 코드 입력 직후 보여줄 안내
//   path  : 바로가기(선택)
export const FEATURES = [
  {
    key: 'community',
    flag: 'communityEnabled',
    label: '익명게시판',
    unlocked: '홈 화면에 익명게시판 버튼이 생겼어요.',
    path: '/boards',
  },
];

export const featureByKey = (key) => FEATURES.find((f) => f.key === key) ?? null;

// 현재 계정에서 풀려 있는 기능들(profile 문서 기준)
export const unlockedFeatures = (cadet) => FEATURES.filter((f) => cadet?.[f.flag] === true);
