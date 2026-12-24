// 교수 이름 비교 — 편람 일괄등록이 같은 사람의 표기 차이(공백·대소문자)를 하나로 맞춘다.

// 공백·대소문자를 지운 비교용 키. "유 훈" → "유훈", "Justin Bunting" → "justinbunting"
export const profKey = (s) => String(s || '').toLowerCase().replace(/\s+/g, '');

// 사람 이름이 아니라 '아직 정해지지 않았다'는 표시. 강의 파일의 담당교수 칸에 이렇게 적혀 오면
// '교수 미정'(professorName = null)으로 둔다.
// 반드시 이름 '전체'가 일치할 때만 자리표시자로 본다 — 부분일치로 걸렀다간
// 김'미정' 교수님이 사라진다.
const PLACEHOLDERS = new Set([
  '미정', '교수미정', '담당미정', '담당교수미정', '미배정', '미상', '미지정',
  '추후', '추후공지', '추후지정', '신임', '신임교수', '신규임용', '초빙',
  '없음', '공란', '해당없음', 'tba', 'tbd', 'n/a', 'na', '-', '--', '.',
]);
export const isPlaceholderProf = (name) => {
  const k = profKey(name);
  return !k || PLACEHOLDERS.has(k);
};
