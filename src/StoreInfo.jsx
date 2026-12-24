import { useEffect } from 'react'
import { Capacitor } from '@capacitor/core'
import { App } from '@capacitor/app'
import './store-info.css'
const mail = 'rokafaapp@gmail.com'
const brand = '애타 · AnyTime'
export const infoPath = location.pathname.replace(/\/+$/, '')
export const isInfo = ['/privacy', '/support', '/delete-account'].includes(infoPath)
export default function StoreInfo() {
  // 이 화면은 전체 문서를 새로 불러와 앱 셸의 뒤로가기 처리(native.js)가 없다 — 앱에서는 여기서 직접 처리한다.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    const added = App.addListener('backButton', () => {
      if (window.history.length > 1) window.history.back(); else location.assign('/');
    });
    return () => { added.then(h => h.remove()).catch(() => {}); };
  }, []);
  const privacy = infoPath === '/privacy'
  const remove = infoPath === '/delete-account'
  const title = privacy ? '개인정보 처리방침' : remove ? '계정 및 데이터 삭제' : '앱 지원'
  const subject = encodeURIComponent(brand + (remove ? ' 계정 및 관련 데이터 삭제 요청' : ' 문의'))
  return <main className="store-info"><article>
    <header><span>{brand}</span><a href="/">앱으로 돌아가기</a></header>
    <h1>{title}</h1>
    {privacy ? <>
      <p>애타는 개인 시간표와 강의 정보를 제공하고 가입 자격을 확인하기 위해 다음 정보를 처리합니다.</p>
      <h2>가입과 자격 확인</h2>
      <p>가입 시 아이디, 비밀번호와 가입 코드를 사용합니다. 가입과 위치 재인증 시 기기의 위치를 서버에 보내 허용 구역인지 확인하고 계정에 확인 시각을 기록합니다. 좌표는 허용 구역 판정에만 사용하며 회원 기록에 보관하지 않습니다. 마지막 확인 시각은 갱신 또는 계정 삭제까지 보관합니다. 위치 권한은 기기 설정에서 변경할 수 있으며 거부하면 가입 또는 재인증이 제한됩니다.</p>
      <h2>서비스 이용</h2>
      <p>계정별 시간표, 성적 입력값, 친구 관계와 기능 설정, 제출한 수정 제안과 문제 신고를 기능 제공과 운영에 사용합니다. 선택한 알림은 브라우저 푸시 구독 주소를 이용합니다. 기기에서 해제할 수 있고 웹 로그아웃 시 해당 브라우저의 알림을 끄고 구독 해제를 요청합니다. 다른 기기의 알림은 해당 기기에서 별도로 해제하세요. 문제 신고 내용은 운영자가 답변과 개선을 위해 확인합니다. 신고 시 선택한 경우에만 웹 푸시 구독 주소를 연결해 답변을 알립니다. 신고하지 않아도 다른 기능을 이용할 수 있습니다. 일반 문의는 답변 후 15일, 미답변은 90일이 지나면 월간 정리 대상입니다. 추가 대화는 마지막 메시지 후 15일이 지나면 매일 정리 대상입니다.</p>
      <h2>모바일 앱의 기능</h2>
      <p>앱은 본인 시간표를 기기에 저장해 인터넷 없이도 마지막 서버 확인 뒤 24시간 동안 보여 줄 수 있습니다. 홈 화면 위젯과 실시간 수업 알림(iPhone 실시간 현황)에는 과목명, 강의실, 시간이 표시되며 위젯 일정은 기기에 최대 14일 보관합니다. Android 실시간 알림은 잠금 화면에 시간만 표시하도록 요청하지만, iPhone 잠금 화면의 실시간 현황에는 과목명과 강의실이 보입니다. 다음 수업 알림과 오늘 일정 요약은 기기에 예약합니다. 원격 알림을 켜면 Google Firebase Cloud Messaging(iPhone은 Apple 푸시 서비스 포함)의 기기 토큰을 서버에 보관합니다. 알림을 끄거나 로그아웃하면 해제를 요청합니다. 로그아웃하면 기기의 위젯 일정도 지웁니다.</p>
      <h2>외부 서비스</h2>
      <p>Google Firebase로 인증·저장·서버 처리를 하고 Cloudflare로 웹 화면을 제공합니다. 자동 가입·악용 방지에는 Google reCAPTCHA와 Cloudflare Turnstile을 사용하며 접속 IP나 기기 정보가 처리될 수 있습니다.</p>
      <h2>보관 및 삭제</h2>
      <p>계정과 개인 시간표는 탈퇴 또는 장기 미인증 계정 정리 시 삭제합니다. 기존 장기 미인증 정리 기록에 아이디 등이 남아 있을 수 있습니다. 작성자를 저장하지 않는 수정 제안과 문제 신고의 처리 기록은 탈퇴와 함께 자동 삭제되지 않을 수 있습니다. 계정 삭제와 관련 자료 삭제는 아래에서 요청할 수 있습니다.</p>
      <h2>열람·정정·삭제·처리정지·동의 철회 문의</h2>
      <p>애타 운영팀 · {mail}</p>
    </> : <>
      {remove ? <>
        <h2>앱에서 직접 삭제</h2>
        <p>웹에서는 프로필, 모바일 앱에서는 내 정보에서 회원 탈퇴를 열고 비밀번호를 다시 입력한 뒤 탈퇴 확정을 선택하세요. 삭제하면 되돌릴 수 없습니다.</p>
        <h2>삭제되는 정보와 남는 정보</h2>
        <p>계정과 프로필, 시간표 등 개인 영역을 삭제합니다. 작성자를 저장하지 않는 수정 제안과 문제 신고의 처리 기록은 남을 수 있습니다.</p>
        <h2>앱 없이 삭제 요청</h2>
        <p>아래 주소로 삭제를 원하는 계정과 요청 범위를 알려 주세요. 운영팀이 본인 여부를 확인한 뒤 처리 결과를 안내합니다. 메일 앱이 열리지 않으면 주소를 복사해 직접 보내 주세요.</p>
      </> : <p>시간표·강의 정보 또는 계정 관련 문의를 접수합니다. 문제가 발생한 화면과 증상을 알려 주세요.</p>}
      <p>비밀번호, 가입 코드, 신분증, 다른 사람의 사진이나 내부 자료는 보내지 마세요.</p>
      <p>{mail}</p>
      <a className="store-action" href={'mailto:' + mail + '?subject=' + subject}>{remove ? '삭제 요청 메일 작성' : '운영팀에 문의'}</a>
    </>}
    <footer><a href="/support">앱 지원</a><a href="/privacy">개인정보 처리방침</a><a href="/delete-account">계정 삭제</a></footer>
  </article></main>
}
