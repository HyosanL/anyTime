import { rmSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import appPresentation from './surfacePlugin.js';
import { VitePWA } from 'vite-plugin-pwa';

// 산출물 세대(epoch). 청크 파일명은 '내용 해시'라 내용이 안 바뀌면 URL 도 그대로다 —
// 그래서 엣지 캐시가 특정 청크 URL 을 오염시키면(2026-07-13: JS 자리에 index.html 이
// immutable 로 1년 눌러앉았다) 재배포만으로는 그 URL 을 벗어날 수 없다. 이 숫자를 올리면
// 전 청크가 새 경로로 옮겨가 오염된 URL 을 통째로 버린다 — 캐시 퍼지 없이 쓰는 탈출구.
// (오염이 또 생기면 e3, e4 … 로 올릴 것. 평상시엔 건드리지 않는다.)
const ASSET_EPOCH = 'e2';

// 앱에 내장하는 빌드는 서비스워커가 필요 없다(있으면 앱 업데이트 뒤에도 옛 화면이 남는다).
const native = ['build:native', 'build:android', 'build:ios'].includes(process.env.npm_lifecycle_event);

export default defineConfig({
  build: {
    rollupOptions: {
      output: {
        entryFileNames: `assets/${ASSET_EPOCH}/[name]-[hash].js`,
        chunkFileNames: `assets/${ASSET_EPOCH}/[name]-[hash].js`,
        assetFileNames: `assets/${ASSET_EPOCH}/[name]-[hash].[ext]`,
        // 자주 바뀌는 앱 코드와 거의 안 바뀌는 벤더를 분리 → 재배포 시 벤더 청크는 캐시 재사용
        // (재방문 사용자의 다운로드량 감소). 초기 총량은 비슷하되 캐시 효율이 오른다.
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          firebase: ['firebase/app', 'firebase/app-check', 'firebase/auth', 'firebase/firestore', 'firebase/functions'],
        },
      },
    },
  },
  plugins: [
    react(),
    !native && appPresentation(),
    native && {
      name: 'local-app-assets',
      apply: 'build',
      writeBundle() {
        for (const file of ['push-sw.js', '_headers', '_redirects']) {
          rmSync(new URL('./dist/' + file, import.meta.url), { force: true });
        }
      },
    },
    VitePWA({
      disable: native,
      // prompt: 새 SW 를 곧바로 강제 리로드하지 않고 '대기' 상태로 둔다 → UpdatePrompt 가
      // "새 버전이 나왔어요 [새로고침]" 배너를 띄우고, 사용자가 눌러 즉시 적용할 수 있다.
      // 누르지 않아도 대기 SW 는 앱을 완전히 닫았다 다시 열면 자동 활성화된다(자동 업데이트 유지).
      // 감지 속도는 UpdatePrompt 가 주기적/포그라운드 복귀 시 registration.update() 로 당긴다.
      registerType: 'prompt',
      includeAssets: ['icons/icon.svg'],
      manifest: {
        name: '애타 - AnyTime',
        short_name: '애타',
        description: '공군사관학교 강의정보 공유 PWA',
        lang: 'ko',
        theme_color: '#ffffff',
        background_color: '#ffffff',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        icons: [
          { src: '/icons/icon.svg', sizes: '192x192', type: 'image/svg+xml', purpose: 'any' },
          { src: '/icons/icon.svg', sizes: '512x512', type: 'image/svg+xml', purpose: 'any' },
          { src: '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable' }
        ],
        // 자기 자신(WebAPK)을 관련 앱으로 등재 → 브라우저에서 getInstalledRelatedApps 로
        // "이미 설치됨"을 감지해 설치 게이트 대신 앱으로 바로 보낼 수 있다(Android Chrome).
        // 두 배포 도메인 모두 등재. prefer_related_applications 는 두지 않는다(true 면 설치 유도가 스토어로 감).
        related_applications: [
          { platform: 'webapp', url: 'https://anytime.rokafa.app/manifest.webmanifest' },
          { platform: 'webapp', url: 'https://anytime.rokafa.app/manifest.webmanifest' }
        ]
      },
      workbox: {
        // 웹푸시 수신 핸들러(public/push-sw.js)를 생성된 sw.js 에 포함.
        // ※ push-sw.js 내용만 바꾸면 SW 갱신이 안 잡힌다 — 수정 시 ?v=N 과
        //   push-sw.js 의 PUSH_SW_VERSION 을 함께 올릴 것.
        importScripts: ['push-sw.js?v=18'],
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        // 관리자 전용 무거운 청크(편람 PDF 파서 pdfjs 등)는 프리캐시에서 제외.
        // 대다수(시간표 확인용)의 설치를 가볍게 유지 — 해당 페이지는 접속 시 그때 로드된다.
        // og.png 는 링크 미리보기 크롤러용(카톡 등) — 앱은 안 쓰므로 프리캐시 제외.
        globIgnores: ['**/syllabus-*.js', '**/pdf.worker*', '**/Admin-*.js', '**/og.png'],
        // 오프라인: 어떤 경로로 새로고침해도 앱 셸(index.html)을 캐시에서 반환
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api/],
        cleanupOutdatedCaches: true,
        // 활성화 즉시 열려 있는 탭까지 새 SW 가 장악한다. iOS standalone PWA 는
        // location.reload() 가 소프트 리로드라 컨트롤러가 안 바뀌어, skipWaiting 만으로는
        // 옛 SW 가 계속 push 를 처리한다(새 알림 종류를 조용히 흘림). clientsClaim 이 있으면
        // 활성화하는 순간 새 SW 가 push 도 처리하고, UpdatePrompt 의 controllerchange→reload 도 걸린다.
        clientsClaim: true
      }
    })
  ]
});
