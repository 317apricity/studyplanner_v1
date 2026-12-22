// Supabase 프로젝트 연결 정보.
// Supabase 대시보드 > Project Settings > API 에서 복사한다.
// - url: Project URL
// - anonKey: anon public 키 (공개돼도 되는 키. 실제 권한은 RLS 정책이 지킨다)
// 주의: service_role 키는 절대 여기에 넣지 않는다. 그 키는 모든 권한을 우회한다.
// 비워 두면 로그인 기능이 꺼지고 기존 로컬 모드로 동작한다.
window.PLANNER_SUPABASE = {
  url: "https://mlvvsfomdypigelgsldt.supabase.co",
  anonKey: "sb_publishable_Jfo7hpwrFwn8gPAIK6EE2Q__j2gRaRw",
};
