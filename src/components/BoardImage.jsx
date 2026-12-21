import { useEffect, useRef, useState } from 'react';
import { boardImageObjectUrl } from '../lib/board';
import '../styles/board.css';

// 원본을 전체화면 오버레이로. 열릴 때만 원본을 로드(에그레스 절감). ESC·배경 탭으로 닫기.
function ImageLightbox({ imageKey, onClose, loader = boardImageObjectUrl }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let active = true; let made;
    loader(imageKey).catch(() => null).then((u) => {
      if (active) { setUrl(u || false); made = u; } else if (u) URL.revokeObjectURL(u);
    });
    return () => { active = false; if (made) URL.revokeObjectURL(made); };
  }, [imageKey, loader]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden'; // 배경 스크롤 잠금
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);
  return (
    <div className="img-lightbox" role="dialog" aria-label="첨부 이미지 원본" aria-modal="true" onClick={onClose}>
      <button type="button" className="img-lightbox-close" aria-label="닫기" onClick={onClose}>×</button>
      {url ? (
        <img
          src={url} className="img-lightbox-img" alt="" draggable={false}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        />
      ) : (
        <div className="img-lightbox-loading">{url === false ? '원본을 열 수 없습니다.' : '원본 불러오는 중…'}</div>
      )}
    </div>
  );
}

// 게시판 이미지: 평소엔 저화질 썸네일, 탭하면 원본을 크게. 인증 blob 표시(다운로드 X).
// loader 로 로드 경로를 바꿀 수 있다(기본: 인증 /api/board-image).
export default function BoardImage({ imageKey, className, loader = boardImageObjectUrl }) {
  return <Preview key={imageKey} imageKey={imageKey} className={className} loader={loader} />;
}

function Preview({ imageKey, className, loader }) {
  const placeholder = useRef(null);
  const [thumb, setThumb] = useState(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let active = true; let made;
    let observer;
    const load = async () => {
      if (!active) return;
      observer?.disconnect();
      const u = await loader(imageKey, { thumb: true }).catch(() => null);
      if (active) { setThumb(u || false); made = u; } else if (u) URL.revokeObjectURL(u);
    };
    if (placeholder.current && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) load();
      }, { rootMargin: '180px' });
      observer.observe(placeholder.current);
    } else load();
    return () => { active = false; observer?.disconnect(); if (made) URL.revokeObjectURL(made); };
  }, [imageKey, loader]);
  if (!thumb) return <div ref={placeholder} className="board-img-ph">{thumb === false ? "이미지를 열 수 없습니다." : "이미지…"}</div>;
  return (
    <>
      <button type="button" className="board-img-btn" aria-label="원본 보기" onClick={() => setOpen(true)}>
        <img
          src={thumb}
          className={className || 'board-img'}
          alt=""
          draggable={false}
          onContextMenu={(e) => e.preventDefault()}
        />
        <span className="board-img-zoom" aria-hidden="true">⤢ 원본</span>
      </button>
      {open && <ImageLightbox imageKey={imageKey} onClose={() => setOpen(false)} loader={loader} />}
    </>
  );
}
