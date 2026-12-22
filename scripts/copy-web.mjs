// 저장소 루트의 웹 파일을 Capacitor용 www/ 폴더로 복사한다.
// (루트 index.html은 GitHub Pages 배포용으로 그대로 둔다.)
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const www = join(root, "www");
rmSync(www, { recursive: true, force: true });
mkdirSync(www, { recursive: true });
for (const file of ["index.html", "style.css", "app.js", "planner-core.js", "privacy.html", "supabase-config.js"]) {
  cpSync(join(root, file), join(www, file));
}
console.log("www/ 준비 완료");
