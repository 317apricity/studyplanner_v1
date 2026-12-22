# 플레이스토어 출시 방법 (스터디 플래너)

준비된 것: 웹앱 코어(일정·할 일·카테고리·자동 이월·누적 저장), Capacitor 설정,
Android 캘린더 연동 플러그인 소스(`android-native/`), 개인정보처리방침, 등록정보 초안.
남은 것: Android 프로젝트 생성·빌드, 개발자 계정, 비공개 테스트, 심사.

## 0. 먼저 알아둘 것

- 삼성 리마인더는 일반 앱이 직접 넣는 공개 API가 없다.
  그래서 할 일 자동 등록은 "카테고리 캘린더에 알림 일정으로 등록"이 기본이고,
  삼성 리마인더 앱 자체에 넣으려면 공유 화면에서 사용자가 저장해야 한다.
- 일정은 휴대폰 캘린더에 직접 등록되므로 삼성 캘린더에서 바로 보인다.
  카테고리마다 다른 캘린더를 연결하면 삼성 캘린더에서도 카테고리별로 나뉜다.
- 2026년 기준 신규 앱은 Android 16(API 36) 타깃이 필요하다. Capacitor 8이 이를 만족한다.

## 1. 개발자 계정 (본인이 해야 함, 제일 오래 걸림)

1. Google Play Console 개발자 계정 등록: 일회성 25달러, 신분증 본인 확인.
2. 2023-11-13 이후 만든 **개인 계정**은 정식 출시 전에
   **테스터 12명 이상이 14일 연속** 참여한 비공개 테스트를 마치고
   프로덕션 출시 권한을 신청해야 한다. 테스터 모집을 미리 시작할 것.

## 2. Android 프로젝트 만들기 (PC 필요)

Node.js 22 이상과 Android Studio가 설치된 PC에서:

```bash
git clone https://github.com/317apricity/studyplanner_v1.git
cd studyplanner_v1
npm install
npm run android:add      # android/ 프로젝트 생성 (Capacitor 8)
```

그다음 `android-native/README.md` 순서대로
플러그인 파일 복사 → MainActivity 등록 → AndroidManifest 권한 추가를 한다.

앱 이름·아이콘·버전은 Android Studio에서 확인한다.
- `capacitor.config.json`의 `appId`(`kr.apricity.studyplanner`)는 출시 후 바꿀 수 없으니 확정할 것.
- 업로드할 때마다 `android/app/build.gradle`의 `versionCode`를 올려야 한다.

## 3. 실기기 테스트

1. 갤럭시 실기기에 디버그 빌드를 설치한다.
2. 일정 추가 → 삼성 캘린더에 뜨는지, 카테고리별 캘린더 연결이 되는지 확인.
3. 할 일 추가 → 알림이 오는지, 완료하면 외부 일정이 지워지는지 확인.
4. 어제 날짜로 미완료 할 일을 만들고 앱을 다시 열어 오늘로 이월되는지 확인.
5. 삼성 리마인더 공유 방식이 열리는지 확인.

## 4. 서명된 AAB 빌드

1. Android Studio → Build → Generate Signed Bundle/APK → Android App Bundle.
2. 업로드 키(keystore)를 새로 만들고 **비밀번호와 파일을 반드시 백업**한다.
   잃어버리면 같은 앱으로 업데이트를 올리기 어려워진다.
   keystore 파일은 절대 GitHub에 올리지 않는다(.gitignore에 이미 제외됨).
3. release 빌드로 `app-release.aab`를 만든다.

## 5. Play Console 등록

1. 앱 만들기 → 이름 "스터디 플래너", 기본 언어 한국어, 무료.
2. 스토어 등록정보: `docs/store-listing.md` 초안 사용.
   아이콘 512×512, 기능 그래픽 1024×500, 스크린샷 2장 이상 준비.
3. 개인정보처리방침 URL 입력:
   GitHub Pages를 켠 뒤 `https://317apricity.github.io/studyplanner_v1/privacy.html`
   (privacy.html의 개발자 이메일을 본인 것으로 먼저 바꿀 것)
4. 앱 콘텐츠 설문: 데이터 보안(기기 내 저장, 캘린더 권한 사용 목적),
   콘텐츠 등급, 타깃 연령 등을 실제 동작대로 답한다.
5. 비공개 테스트 트랙에 AAB 업로드 → 테스터 12명 이상 초대 → 14일 연속 유지.
6. 프로덕션 출시 권한 신청 → 승인 후 프로덕션 트랙에 출시.

## 일정 감각

- 코드 준비: 완료(실기기 검증 전)
- 개발자 계정 + 본인 확인: 며칠 걸릴 수 있음
- 비공개 테스트: 최소 14일
- 심사: 보통 며칠

즉, 계정을 오늘 만들어도 정식 출시까지 최소 3주 정도로 보는 게 현실적이다.
