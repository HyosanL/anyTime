import { NavLink, useLocation } from 'react-router-dom';
import { useAuthContext } from '../contexts/AuthContext';
import Icon from './Icon';

// 앱의 주요 화면 사이를 한 번에 오가는 하단 탭. 상세·작성 화면에서는 숨겨 뒤로가기만 남긴다.
const TABS = [
  { to: '/', label: '시간표', icon: 'home', end: true },
  { to: '/rooms', label: '빈 강의실', icon: 'room' },
];
const SHOW_ON = new Set(['/', '/search', '/rooms', '/calc', '/profile', '/friends']);

export default function TabBar() {
  const { pathname } = useLocation();
  const { session } = useAuthContext();
  if (!session || !SHOW_ON.has(pathname)) return null;
  return (
    <nav className="tabbar" aria-label="주요 메뉴">
      {TABS.map((t) => (
        <NavLink key={t.to} to={t.to} end={t.end} className="tabbar-item">
          <Icon name={t.icon} size={22} />
          <span>{t.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
