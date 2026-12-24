# 애타 (AnyTime)

**[애타 변경 기록 · PWA와 달라진 점 · 위젯 사용법 · 배포 현황](CHANGELOG.md)**

[현재 Android·iPhone 내장형 앱 빌드와 배포 검사](NATIVE.md)

[후임자 인계 · 새 clone 검사 · 빌드와 내부 시험 배포 · 권한 회수](mobile/HANDOFF.md)

[Android·iOS 앱 개발과 스토어 출시 준비](mobile/README.md) · [네이티브 전환 작업표](mobile/ROADMAP.md)

> **공군사관학교 시간표 앱** — 강의 정보 확인, 시간표 짜기, 빈 강의실 찾기를 위한 모바일 우선 웹앱.

[![PWA](https://img.shields.io/badge/PWA-installable-5A0FC8)](https://web.dev/progressive-web-apps/)
[![React](https://img.shields.io/badge/React-19-61DAFB)](https://react.dev)
[![Vite](https://img.shields.io/badge/Vite-6-646CFF)](https://vitejs.dev)
[![Firebase](https://img.shields.io/badge/Firebase-Firestore%20%2B%20Functions-FFCA28)](https://firebase.google.com)
[![Cloudflare](https://img.shields.io/badge/Cloudflare-Pages-F38020)](https://pages.cloudflare.com)

**🔗 라이브 · [anytime.rokafa.app](https://anytime.rokafa.app)** — 브라우저로 접속해 홈 화면에 추가하면 앱처럼 쓸 수 있습니다.

---

## ✨ 핵심 기능

| 기능 | 설명 |
|---|---|
| 🔐 **위치 기반 가입** | 가입코드 + 지오펜싱을 서버에서 검증. 교내 인원만 가입·재인증. |
| 🗓 **확정시간표** | 본인만 접근. 주간 그리드·연강 셀 병합. 편람에 없는 강의는 직접추가. 요일·교시 겹침 자동 차단. |
| 🔎 **강의·빈 강의실** | 학기별 강의 검색, 분반의 담당 교수·시간·강의실, 지금 비어 있는 강의실. |
| 🧙 **시간표 마법사** | 듣고 싶은 과목으로 겹치지 않는 시간표를 만듭니다. |
| 🔔 **알림** | 다음 수업·오늘 일정 알림, 홈 화면 위젯. |
| ✏️ **정보 수정 제안** | 잘못된 교수/시간/강의실을 익명 제안. 동일 제안이 모이면 자동 반영. |

## 🕵️ 프라이버시

- **수정 제안과 문제 신고에 작성자를 저장하지 않습니다.** 도배를 막는 횟수 기록(계정·시각, 가입 시도는 IP 해시)은 잠시 남았다가 지워집니다. 다만 DB 관리 권한자가 저장 시각을 맞춰 보는 것까지는 막지 못합니다.
- **푸시 구독에 사용자 ID를 저장하지 않습니다.** 브라우저가 발급한 endpoint만 등록됩니다(관리자 기기 제외).
- 시간표·성적 입력값은 본인만 읽을 수 있습니다.

## 📱 설치

별도 설치 없이 브라우저에서 바로 쓰거나, 홈 화면에 추가해 앱처럼 사용할 수 있습니다(PWA).

- **Android · 데스크톱**: [anytime.rokafa.app](https://anytime.rokafa.app) 접속 → 주소창의 **설치 / 홈 화면에 추가**
- **iOS**: Safari로 접속 → 공유 → **홈 화면에 추가**

## 🧱 기술 스택

```
프론트   Vite + React + react-router  ·  PWA(vite-plugin-pwa / Workbox)
백엔드   Firebase (Auth · Firestore · Cloud Functions · App Check)
호스팅   Cloudflare Pages + Pages Functions
푸시     표준 Web Push(VAPID) — 외부 푸시 서비스 불필요
```

---

<sub>공군사관학교 생도 프로젝트 · 모든 텍스트·시각은 한국어·KST 기준.</sub>
