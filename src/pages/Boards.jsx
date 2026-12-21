import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { listBoards, createBoard, listFavoriteIds, addFavorite, removeFavorite } from '../lib/board';

import PullToRefresh from '../components/PullToRefresh';
import '../styles/board.css';

export default function Boards() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [boards, setBoards] = useState(null); // null = 확인 전
  const [favs, setFavs] = useState([]);
  const seq = useRef(0);
  const [failed, setFailed] = useState(false);

  async function load() {
    const current = ++seq.current;
    setFailed(false);
    try {
      const [bs, fs] = await Promise.all([listBoards(), listFavoriteIds()]);
      if (seq.current === current) { setBoards(bs); setFavs(fs); }
    } catch {
      if (seq.current === current) { setBoards(null); setFavs([]); setFailed(true); }
    }
  }
  useEffect(() => { load(); return () => { seq.current++; }; }, []);

  async function toggleFav(id, isFav) {
    if (isFav) await removeFavorite(id); else await addFavorite(id);
    setFavs(previous => isFav ? previous.filter(value => value !== id) : [...new Set([...previous, id])]);
  }

  const exact = (boards ?? []).some((b) => b.name === q.trim());
  const favSet = new Set(favs);
  const needle = q.trim().toLowerCase();
  const sorted = (boards ?? []).filter(b => (b.name || '').toLowerCase().includes(needle)).sort((a, b) => (favSet.has(b.id) ? 1 : 0) - (favSet.has(a.id) ? 1 : 0));

  return (
    <PullToRefresh className="page noscreenshot" onRefresh={load}>
      <header className="page-header is-large">
        <h1>익명게시판</h1>
      </header>

      <div className="search-bar">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="최근 게시판 100개 검색" placeholder="최근 게시판 100개 검색" />
      </div>

      {failed && <button type="button" onClick={load}>목록을 불러오지 못했습니다. 다시 시도</button>}
      {!failed && boards === null && <p role="status">불러오는 중…</p>}
      {!q.trim() && (
        <p className="board-create-hint">찾는 게시판이 없나요? 검색하면 원하는 이름으로 바로 새 게시판을 만들 수 있어요.</p>
      )}

      {boards && q.trim() && !exact && (
        <div className="board-create">
          <span className="board-create-text">'{q.trim()}' 게시판이 없나요?<br />새로 만들어 첫 글을 남겨보세요.</span>
          <button className="btn-add btn-sm" onClick={async () => { const id = await createBoard(q.trim()); if (id) navigate(`/board/${id}`); }}>새 게시판 만들기</button>
        </div>
      )}


      <h3 className="section-label">게시판 목록</h3>
      <ul className="board-dir">
        <li>
        <Link to="/board/hot" className="board-hot-link">
          <span className="board-hot-body">
            <span className="board-hot-title">HOT 게시판</span>
            <span className="board-hot-sub">지금 가장 화제인 글 모아보기</span>
          </span>
          <span className="post-chevron">›</span>
        </Link>
        </li>
        {sorted.map((b) => {
          const isFav = favSet.has(b.id);
          const initial = (b.name || '#').trim().charAt(0) || '#';
          return (
            <li key={b.id}>
              <Link to={`/board/${b.id}`} className="board-dir-row">
                <span className="board-dir-lead">{initial}</span>
                <span className="board-dir-name">{b.name}</span>
                <button
                  className={`fav-btn${isFav ? ' on' : ''}`}
                  onClick={(e) => { e.preventDefault(); toggleFav(b.id, isFav); }}
                  title="즐겨찾기"
                >{isFav ? '★' : '☆'}</button>
                <span className="post-chevron">›</span>
              </Link>
            </li>
          );
        })}

        {boards !== null && sorted.length === 0 && !q.trim() && (
          <li className="empty">
            <span>아직 게시판이 없습니다.</span>
          </li>
        )}
      </ul>
    </PullToRefresh>
  );
}
