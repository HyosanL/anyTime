export default function LocationChoice({ checked, disabled, onChange }) {
  return <span className="consent" style={{ display: 'block', lineHeight: 1.6 }}>
    <span style={{ display: 'block' }}>가입·자격 재확인 때 정확한 위치(위도·경도)를 한 번 서버로 보내 허용 구역인지 확인합니다. 좌표는 판정에만 쓰고 회원 기록에는 저장하지 않습니다. 마지막 확인 시각은 다음 확인 또는 계정 삭제까지 보관합니다. 거부하면 가입이나 자격 갱신이 제한됩니다. 기기 설정에서 권한을 끄고 지원 창구에 철회·삭제를 요청할 수 있습니다.</span>
    <label>
      <input type="checkbox" checked={checked} disabled={disabled}
        onChange={event => onChange(event.target.checked)} />
      [필수] 이번 자격 확인을 위한 개인위치정보 수집·이용에 동의합니다.
    </label>
    {' '}<a href="/privacy">개인정보 처리방침</a>
  </span>;
}
