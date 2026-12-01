// 화면 chrome 용 선 아이콘. 이모지는 기기마다 모양이 달라 앱이 어수선해 보인다 → 한 세트로 통일.
const P = {
  home: 'M3 11.5 12 4l9 7.5M5.5 10v9.5h13V10',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm9 16-4.2-4.2',
  prof: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.5 20a7.5 7.5 0 0 1 15 0',
  room: 'M6 20V4.5h12V20M4 20h16M14.5 12.5v.01',
  calc: 'M6 3.5h12v17H6zM9 7.5h6M9 12h.01M12 12h.01M15 12h.01M9 16h.01M12 16h.01M15 16h.01',
  chat: 'M4 5.5h16v10.5H9.5L5.5 19.5V16H4z',
  shield: 'M12 3.5 5 6.2v5.3c0 4.3 2.8 7.2 7 9 4.2-1.8 7-4.7 7-9V6.2z',
  flag: 'M6 20.5V4m0 1h11l-2 3.5 2 3.5H6',
  shieldcheck: 'M12 3.5 5 6.2v5.3c0 4.3 2.8 7.2 7 9 4.2-1.8 7-4.7 7-9V6.2zM9 12l2.2 2.2L15.2 10',
  image: 'M4 5h16v14H4zM4 16l4.5-4.5 4 4 3-3L20 16M9 9.5v.01',
  people: 'M9 11a3.2 3.2 0 1 0 0-6.4A3.2 3.2 0 0 0 9 11zM3 19a6 6 0 0 1 12 0M16 5.2a3.2 3.2 0 0 1 0 5.6M18 14a6 6 0 0 1 3 5',
  palette: 'M12 3.5a8.5 8.5 0 1 0 0 17c1.4 0 1.8-1 1.3-2-.5-1 0-2.2 1.3-2.2H17a3.5 3.5 0 0 0 3.5-3.5C20.5 7 16.8 3.5 12 3.5zM7.5 11v.01M10 7.5v.01M14 7.5v.01',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6 6 18',
  calendar: 'M4 6h16v14H4zM4 10.5h16M8.5 3.5v4M15.5 3.5v4',
  wand: 'm5 19 10-10m-2-3 1-2 1 2 2 1-2 1-1 2-1-2zM18 14l.7-1.4L20 12l-1.3-.6L18 10l-.7 1.4L16 12l1.3.6z',
  alert: 'M12 4 2.8 19.5h18.4zM12 10v4.5M12 17v.01',
  book: 'M4 5.5C7 4.5 9.5 5 12 7c2.5-2 5-2.5 8-1.5v13c-3-1-5.5-.5-8 1.5-2.5-2-5-2.5-8-1.5z',
  pin: 'M12 21s6.5-5.7 6.5-11A6.5 6.5 0 0 0 5.5 10c0 5.3 6.5 11 6.5 11zM12 12.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z',
  check: 'm5 12.5 4.5 4.5L19 7.5',
};

export default function Icon({ name, size = 20, className, ...rest }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      <path d={P[name]} />
    </svg>
  );
}
