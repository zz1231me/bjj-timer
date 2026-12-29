# BJJ Timer

주짓수 도장용 스파링/휴식 라운드 타이머. GitHub Pages 웹앱 + Android WebView 앱.

**Live**: https://zz1231me.github.io/bjj-timer/
**APK**: [`bjj-timer.apk`](bjj-timer.apk) (Android 7.0 이상)

## 기능

- 프리셋 기반 타이머 (스파링 시간, 휴식 시간, 종료 경고)
- 무한 루프: 스파링 → 휴식 → 스파링 반복 (휴식 0초면 바로 다음 라운드)
- 라운드가 끝나면 0을 1초 보여준 뒤 다음 구간 시작
- 상태별 화면: 스파링(빨간 펄스), 종료 경고(빠른 빨간 펄스), 휴식(파랑), 일시정지(숫자 깜빡임)
- 1분 이상은 두 줄(`5m` / `00`), 1분 미만은 한 줄, 9초 이하는 더 크게 표시
- 종료 경고 시간(프리셋별 없음·3초·5초·10초) 동안 째깍 소리 + 진동
- 벨소리 7종, 벨 길이 1~3초, 음량 0~100% (기기 음량이 너무 작으면 시작할 때 안내)
- 운영 스케줄: 시간대 동안 화면 켜짐 유지, 종료 시 화면 끄기 (터치하면 다시 켜짐)
  - 종료 시간에 타이머가 돌고 있으면 그 라운드까지 하고 종료, 대기·일시정지 상태면 5분간 조작이 없을 때 종료
  - 종료 시간 뒤에 직접 시작한 타이머는 계속 동작하고, 2시간 동안 조작이 없으면 라운드가 끝날 때 종료 (운영 시간이 시작되면 종료하지 않음)
- 실수 방지: 프리셋 삭제는 두 번 눌러야 동작, 저장하지 않은 변경은 한 번 더 확인, 진행 중에는 뒤로가기로 나가지지 않음, 더블탭은 한 번으로 처리, 당겨서 새로고침 차단
- 장시간 안정성: 앱이 튕기거나 새로고침돼도 진행 중이던 타이머를 이어서 표시, 렌더러가 죽어도 앱이 꺼지지 않고 자동 복구, 오래된 WebView 호환 폴백
- 운영 스케줄 시작·종료를 같은 시간으로 두면 24시간 운영
- 화면 고정 (Android 앱, 설정 > 화면 고정): 홈·최근 앱 버튼으로 앱을 나갈 수 없게 고정, 앱을 켤 때마다 자동 고정
- 키보드: 숫자 1~9로 프리셋 열기·바꾸기(타이머 화면에서도 가능, 일시정지 중에는 같은 숫자를 두 번, 진행 중에는 안 바뀜)와 프리셋 정보 알림창, 스페이스바로 시작·일시정지·계속, ESC로 뒤로 가기 (진행 중에는 나가지 않고, 일시정지 상태에서는 두 번 눌러야 리셋 후 나감)
- 오프라인 동작 (서비스 워커 캐시, 폰트 포함)
- 설정은 기기별 localStorage에 저장 (손상된 값은 자동 복구)

## 프로젝트 구조

```
timer/
├── index.html          # 화면 4개: 대시보드, 타이머, 프리셋 편집, 설정
├── manifest.json       # PWA manifest
├── icon.svg            # 앱 아이콘 / 파비콘
├── sw.js               # 서비스 워커 (앱 파일 network-first, 폰트 cache-first)
├── css/style.css       # 전체 스타일 (상태별 색상, 반응형 숫자 크기)
├── js/
│   ├── app.js          # 화면 전환(history 기반), UI 갱신, 이벤트
│   ├── timer.js        # 타이머 엔진 (IDLE/RUNNING/PAUSED/RESTING 상태 머신)
│   ├── settings.js     # 프리셋/앱 설정 저장 및 검증
│   ├── sound.js        # Web Audio API 벨 합성 (7종)
│   └── bridge.js       # Android 브릿지 + 웹 폴백 (Wake Lock, 진동)
├── bjj-timer.apk       # 빌드된 Android 앱
└── android/            # Android WebView 래퍼 (Kotlin)
    └── app/src/main/
        ├── java/com/bjjtimer/app/
        │   ├── MainActivity.kt      # WebView, 풀스크린, 뒤로가기, 오프라인 화면
        │   └── WebAppInterface.kt   # JS ↔ Kotlin 브릿지 (화면 켜짐, 진동, 오디오 포커스)
        └── AndroidManifest.xml
```

## 설계 메모

- **타이머 정확도**: 모든 전환을 예정된 종료 시각 기준으로 계산하므로 탭이 백그라운드에 있거나 화면이 꺼져도 시간이 밀리지 않습니다. 화면이 켜져 있는 동안은 단조 시계를 써서 기기 시계가 보정돼도 라운드 길이가 바뀌지 않습니다. 3초 이상 지난 전환의 벨은 생략합니다.
- **뒤로가기 (Android)**: 네이티브 뒤로가기가 먼저 페이지(`BJJApp.onBack`)에 물어보고, 타이머가 진행 중이면 절대 앱을 닫지 않습니다.
- **숫자 크기**: 상태가 아니라 자릿수로 정해서 일시정지해도 크기가 변하지 않습니다. 화면 높이에 맞춘 상한(`cqh`)이 있어 태블릿·데스크톱·가로 화면에서도 잘리지 않습니다.
- **업데이트**: 서비스 워커가 network-first라서 온라인이면 항상 최신 버전을 받습니다. 하루 한 번, 타이머가 멈춰 있을 때만 새로고침하며, 계속 켜 둔 화면도 대시보드에서 10분간 조작이 없으면 스스로 새로고침합니다.

## 배포할 때

1. `index.html`의 모든 `?v=N`과 `sw.js`의 `VERSION`을 같은 숫자로 함께 올립니다. (다르면 업데이트가 반영되지 않거나 오프라인 실행이 깨집니다)
2. 웹을 먼저 올리고, 그다음 APK를 배포합니다.

## 개발

```bash
npx serve -l 8080 -s          # 로컬 서버
```

Android APK 빌드 (JDK 17, Android SDK 필요):

```bash
cd android && ./gradlew assembleRelease
cp app/build/outputs/apk/release/app-release.apk ../bjj-timer.apk
```

서명 키는 저장소에 없습니다. `android/local.properties`의 `signing.properties=`에 서명 정보 파일 경로를 적어야 서명된 APK가 나옵니다.
v1.3 이하(디버그 서명)에서 올릴 때는 앱을 지우고 다시 설치해야 하며, 저장한 프리셋과 설정은 사라집니다.

## 기술 스택

- **웹**: HTML/CSS/JS (프레임워크 없음), Web Audio API, Pretendard (`fonts/`에 포함, SIL OFL)
- **Android**: Kotlin, WebView, minSdk 24 / targetSdk 34
- **배포**: GitHub Pages (main 브랜치 루트)
