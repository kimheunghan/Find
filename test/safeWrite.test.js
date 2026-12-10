const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { writeFileSafe, removeLeftovers } = require("../src/safeWrite");

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "findinside-safewrite-"));
}

test("안전 저장: 새 내용으로 바뀌고 임시 파일이 남지 않는다", async () => {
  const dir = tempDir();
  const file = path.join(dir, "settings.json");
  fs.writeFileSync(file, '{"old":true}');
  await writeFileSafe(file, '{"new":true}', "utf8");
  assert.strictEqual(fs.readFileSync(file, "utf8"), '{"new":true}');
  assert.deepStrictEqual(fs.readdirSync(dir), ["settings.json"]);
  await writeFileSafe(path.join(dir, "license.dat"), Buffer.from([1, 2, 3]));
  assert.deepStrictEqual([...fs.readFileSync(path.join(dir, "license.dat"))], [1, 2, 3]);
});

test("안전 저장: 쓰는 도중 강제로 닫혀도 예전 파일은 온전하다", () => {
  const dir = tempDir();
  const file = path.join(dir, "index.json");
  const old = JSON.stringify({ entries: Array.from({ length: 1000 }, (_, i) => `C:\\자료\\${i}.hwp`) });
  fs.writeFileSync(file, old);
  // 큰 내용을 쓰기 시작하자마자 프로그램을 강제로 끝낸다 (Store 업데이트 때 Windows가 앱을 닫는 것과 같은 상황)
  const script = `
    const { writeFileSafe } = require(${JSON.stringify(path.join(__dirname, "..", "src", "safeWrite.js"))});
    writeFileSafe(${JSON.stringify(file)}, "x".repeat(200 * 1024 * 1024), "utf8");
    setTimeout(() => process.kill(process.pid, "SIGKILL"), 30);
  `;
  spawnSync(process.execPath, ["-e", script]);
  assert.strictEqual(fs.readFileSync(file, "utf8"), old);
});

test("남은 임시 파일 지우기: 임시 파일만 지운다", async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, "findinside-index.json"), "{}");
  fs.writeFileSync(path.join(dir, "findinside-index.json.1234-1.tmp"), "반쯤");
  fs.writeFileSync(path.join(dir, "memo.tmp"), "사용자 파일");
  assert.strictEqual(await removeLeftovers(dir), 1);
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ["findinside-index.json", "memo.tmp"]);
  assert.strictEqual(await removeLeftovers(path.join(dir, "없는 폴더")), 0);
});
