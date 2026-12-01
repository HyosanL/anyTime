import { useAuthContext } from '../contexts/AuthContext';

// 게시판 기능을 이 계정에 보여도 되는가. 꺼진 계정에는 게시판이 있다는 티가 어디에도 나면 안 되므로
// 탭·홈·문구 모두 이 기준 하나를 쓴다. 서버가 '열림'을 확인했고(boardOpen===true), 지금 로그인한 본인
// 프로필(다른 계정의 캐시가 아님)이 권한을 가진 경우에만 true — 응답 전·캐시 불일치 순간엔 false.
export default function useBoardVisible() {
  const { settings, session, cadet } = useAuthContext();
  return settings?.boardOpen === true && !!session && cadet?.id === session.uid && cadet?.communityEnabled === true;
}
