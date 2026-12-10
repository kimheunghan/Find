// 파일을 안전하게 저장하기
//
// fs.writeFile로 바로 덮어쓰면, 쓰는 도중에 앱이 강제로 닫혔을 때(Store 업데이트 때 Windows가 앱을 닫는 경우,
// 작업 관리자로 끄는 경우, 전원이 꺼진 경우) 파일이 반쯤만 써진 채 남는다. 그러면 설정이 기본값으로 돌아가거나
// 색인을 처음부터 다시 만들어야 한다.
// 그래서 같은 폴더의 임시 파일에 다 쓴 뒤 이름을 바꿔 끼운다. 이름 바꾸기는 한 번에 일어나므로
// 어느 순간에 닫혀도 예전 파일이나 새 파일 중 하나는 온전히 남는다.
const fs = require("node:fs/promises");
const path = require("node:path");

let counter = 0;

// 백신·검색 색인 프로그램이 파일을 잠깐 열고 있으면 이름 바꾸기가 EPERM·EBUSY로 실패할 수 있어 몇 번 다시 해 본다.
async function renameWithRetry(from, to, tries = 5) {
  for (let i = 0; ; i += 1) {
    try {
      await fs.rename(from, to);
      return;
    } catch (error) {
      if (i + 1 >= tries || !["EPERM", "EBUSY", "EACCES"].includes(error.code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50 * (i + 1)));
    }
  }
}

async function writeFileSafe(file, data, encoding) {
  counter += 1;
  const temp = `${file}.${process.pid}-${counter}.tmp`;
  try {
    await fs.writeFile(temp, data, encoding);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
  try {
    await renameWithRetry(temp, file);
  } catch {
    // 끝내 바꿔 끼우지 못하면(다른 프로그램이 계속 잡고 있음) 예전처럼 바로 덮어쓴다 — 저장을 못 하는 것보다 낫다
    await fs.rm(temp, { force: true }).catch(() => {});
    await fs.writeFile(file, data, encoding);
  }
}

// 쓰는 도중 강제로 닫혀 남은 임시 파일을 지운다. 앱이 켜질 때 부른다(앱은 한 번에 하나만 켜지므로 쓰는 중인 파일은 없다).
const LEFTOVER = /\.\d+-\d+\.tmp$/;

async function removeLeftovers(dir) {
  let names = [];
  try {
    names = await fs.readdir(dir);
  } catch {
    return 0;
  }
  let removed = 0;
  for (const name of names) {
    if (!LEFTOVER.test(name)) continue;
    await fs.rm(path.join(dir, name), { force: true }).then(() => { removed += 1; }, () => {});
  }
  return removed;
}

module.exports = { writeFileSafe, removeLeftovers };
