# Android 네이티브 연동 붙이는 법

`npx cap add android`로 `android/` 프로젝트를 만든 뒤, 아래 3가지만 하면
앱에서 삼성 캘린더(휴대폰 캘린더)에 직접 등록할 수 있다.

## 1. 플러그인 파일 복사

`PlannerCalendarPlugin.kt`를 아래 경로에 복사한다.
패키지명이 `capacitor.config.json`의 `appId`와 같은지 확인할 것.

```
android/app/src/main/java/kr/apricity/studyplanner/PlannerCalendarPlugin.kt
```

## 2. MainActivity에 등록

`android/app/src/main/java/kr/apricity/studyplanner/MainActivity.java`를 열고
`onCreate` 안에서 `super.onCreate(...)` **전에** 한 줄 추가한다.

```java
registerPlugin(PlannerCalendarPlugin.class);
```

Kotlin으로 만든 프로젝트라면 `registerPlugin(PlannerCalendarPlugin::class.java)`.

## 3. AndroidManifest 권한 추가

`android/app/src/main/AndroidManifest.xml`의 `<manifest>` 바로 아래에 추가한다.

```xml
<uses-permission android:name="android.permission.READ_CALENDAR" />
<uses-permission android:name="android.permission.WRITE_CALENDAR" />
```

## 동작 방식

- **일정**: 카테고리에 연결해 둔 캘린더(`calendarId`)에 시작 10분 전 알림과 함께 등록된다.
  삼성 캘린더는 휴대폰 캘린더들을 그대로 보여주므로, 카테고리마다 다른 캘린더를 골라두면
  삼성 캘린더에서도 카테고리별로 나뉘어 보인다.
- **할 일 (기본)**: 카테고리 캘린더에 알림 있는 일정으로 자동 등록된다.
  완료하면 외부 일정이 삭제되고, 미완료로 이월되면 알림 날짜가 다음 날로 옮겨진다.
- **할 일 (공유 방식)**: 삼성 리마인더 앱으로 공유 화면을 연다.
  삼성 리마인더는 일반 앱이 직접 넣는 공개 API가 없어서, 최종 저장은 사용자가 눌러야 한다.

## 주의

- 캘린더 권한은 앱에서 처음 등록할 때 시스템 팝업으로 요청된다.
  거부하면 앱 내부 저장만 되고, 연동 상태에 "연동 실패"로 표시된다.
- 이 플러그인 코드는 아직 실제 기기에서 컴파일·실행 검증을 하지 않았다.
  Android Studio에서 처음 빌드할 때 오류가 나면 그 메시지를 기준으로 고쳐야 한다.
