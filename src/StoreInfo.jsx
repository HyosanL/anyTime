import './store-info.css'
const mail = 'rokafaapp@gmail.com'
const brand = '애타 · AnyTime'
export const infoPath = location.pathname.replace(/\/+$/, '')
export const isInfo = ['/privacy', '/support', '/delete-account'].includes(infoPath)
export default function StoreInfo() {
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
      <p>가입 시 아이디, 비밀번호와 가입 코드를 사용합니다. 가입과 위치 재인증 시 기기의 위치를 서버에 보내 허용 구역인지 확인하고 계정에 확인 시각을 기록합니다. 위치 권한은 기기 설정에서 변경할 수 있으며 거부하면 가입 또는 재인증이 제한됩니다.</p>
      <h2>서비스 이용</h2>
      <p>계정별 시간표, 성적 입력값, 친구 관계와 기능 설정, 작성한 자료·게시물·신고를 기능 제공과 운영에 사용합니다. 선택한 알림은 브라우저 푸시 구독 주소를 이용하며 기기에서 해제할 수 있습니다. 문제 신고에는 화면 경로와 브라우저 정보가 포함될 수 있습니다.</p>
      <h2>외부 서비스</h2>
      <p>Google Firebase로 인증·저장·서버 처리를 하고 Cloudflare로 웹 화면과 첨부파일을 제공합니다. 자동 가입·악용 방지에는 Google reCAPTCHA와 Cloudflare Turnstile을 사용하며 접속 IP나 기기 정보가 처리될 수 있습니다.</p>
      <h2>보관 및 삭제</h2>
      <p>계정별 정보는 탈퇴 또는 장기 미인증 계정 정리 시 삭제됩니다. 익명 강의평·메모·족보·게시글은 회원 탈퇴 뒤에도 남습니다. 계정 삭제와 관련 자료 삭제는 아래에서 요청할 수 있습니다.</p>
      <h2>열람·정정·삭제·처리정지 문의</h2>
      <p>애타 운영팀 · {mail}</p>
    </> : <>
      {remove ? <>
        <h2>앱에서 직접 삭제</h2>
        <p>프로필에서 회원 탈퇴를 열고 비밀번호를 다시 입력한 뒤 탈퇴 확정을 선택하세요. 삭제하면 되돌릴 수 없습니다.</p>
        <h2>삭제되는 정보와 남는 정보</h2>
        <p>계정과 프로필, 시간표, 레벨 등 개인 영역을 삭제합니다. 익명 강의평·메모·족보·게시글은 남습니다. 직접 작성한 자료의 삭제를 원하면 탈퇴 전에 개별 삭제하거나 관련 내용을 알려 주세요.</p>
        <h2>앱 없이 삭제 요청</h2>
        <p>아래 주소로 삭제를 원하는 계정과 요청 범위를 알려 주세요. 운영팀이 본인 여부를 확인한 뒤 처리 결과를 안내합니다. 메일 앱이 열리지 않으면 주소를 복사해 직접 보내 주세요.</p>
      </> : <p>시간표·강의 정보·게시물 신고 또는 계정 관련 문의를 접수합니다. 문제가 발생한 화면과 증상을 알려 주세요.</p>}
      <p>비밀번호, 가입 코드, 신분증, 다른 사람의 사진이나 내부 자료는 보내지 마세요.</p>
      <p>{mail}</p>
      <a className="store-action" href={'mailto:' + mail + '?subject=' + subject}>{remove ? '삭제 요청 메일 작성' : '운영팀에 문의'}</a>
    </>}
    <footer><a href="/support">앱 지원</a><a href="/privacy">개인정보 처리방침</a><a href="/delete-account">계정 삭제</a></footer>
  </article></main>
}
