'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const test = require('node:test');
const assert = require('node:assert/strict');

// Isolate DB in a temporary file for API integration tests (never touches repo data.json)
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'drakengame-sudoku-test-'));
process.env.DB_PATH = path.join(tmpDir, 'test-data.json');
delete process.env.DATABASE_URL;

const express = require('express');
const db = require('../server/db');
const { createAuthRouter } = require('../server/auth');
const { createGamesRouter } = require('../server/games');
const { loadPuzzleBank } = require('../server/sudoku');

let server;
let baseUrl;

async function reqJson(method, urlPath, { body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

test.before(async () => {
  await db.init();
  const app = express();
  app.use(express.json());
  app.use('/api', createAuthRouter());
  app.use('/api/games', createGamesRouter());
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await db.close();
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {}
});

test('Kho đề tĩnh có >= 200 đề mỗi mức và không trùng lặp', () => {
  const bank = loadPuzzleBank();
  const uniquePuzzles = new Set();
  for (let lvl = 1; lvl <= 4; lvl++) {
    assert.ok(bank.byLevel[lvl].length >= 200, `Mức ${lvl} phải có >= 200 đề`);
    for (const p of bank.byLevel[lvl]) {
      assert.ok(!uniquePuzzles.has(p.puzzleStr), `Phát hiện đề trùng: ${p.id}`);
      uniquePuzzles.add(p.puzzleStr);
    }
  }
});

test('Không gửi nghiệm trước khi kết thúc; từ chối lưới sai, sửa ô cho sẵn và nộp 2 lần', async () => {
  // Register user
  const reg = await reqJson('POST', '/api/register', {
    body: { username: 'sudoku_tester_1', password: 'password123' },
  });
  assert.equal(reg.status, 200);
  const token = reg.data.token;

  // Start a Level 1 session
  const started = await reqJson('POST', '/api/games/sudoku/start', {
    token,
    body: { level: 1 },
  });
  assert.equal(started.status, 200);
  assert.ok(started.data.sessionId);
  assert.equal(started.data.level, 1);
  assert.equal(started.data.puzzle.length, 81);
  assert.equal(started.data.solution, undefined, 'Không được gửi nghiệm về client!');

  // Check session sync endpoint also does not leak solution
  const synced = await reqJson('GET', `/api/games/sudoku/session/${started.data.sessionId}`, { token });
  assert.equal(synced.status, 200);
  assert.equal(synced.data.solution, undefined, 'GET /session không được lộ nghiệm!');

  const bank = loadPuzzleBank();
  const entry = bank.byId.get(started.data.puzzleId);
  assert.ok(entry);

  // 1) Reject modified given cell
  const tampered = entry.solution.slice();
  const givenIdx = entry.puzzle.findIndex((v) => v !== 0);
  tampered[givenIdx] = (tampered[givenIdx] % 9) + 1;
  const resTampered = await reqJson('POST', '/api/games/sudoku/submit', {
    token,
    body: { sessionId: started.data.sessionId, grid: tampered },
  });
  assert.equal(resTampered.status, 400);
  assert.equal(resTampered.data.code, 'GIVENS_MODIFIED');

  // 2) Reject wrong full grid (on non-given cell) — must NOT close session
  const wrongGrid = entry.solution.slice();
  const emptyIdx = entry.puzzle.findIndex((v) => v === 0);
  wrongGrid[emptyIdx] = (wrongGrid[emptyIdx] % 9) + 1;
  const resWrong = await reqJson('POST', '/api/games/sudoku/submit', {
    token,
    body: { sessionId: started.data.sessionId, grid: wrongGrid },
  });
  assert.equal(resWrong.status, 400);
  assert.equal(resWrong.data.code, 'INCORRECT_SOLUTION');

  // 3) Submit valid solution -> succeeds & ranked
  const resOk = await reqJson('POST', '/api/games/sudoku/submit', {
    token,
    body: { sessionId: started.data.sessionId, grid: entry.solution },
  });
  assert.equal(resOk.status, 200);
  assert.equal(resOk.data.ok, true);
  assert.equal(resOk.data.ranked, true);
  assert.equal(resOk.data.usedHint, false);
  assert.ok(resOk.data.elapsedMs >= 1000);

  // 4) Second submit on same session -> rejected 409
  const resDouble = await reqJson('POST', '/api/games/sudoku/submit', {
    token,
    body: { sessionId: started.data.sessionId, grid: entry.solution },
  });
  assert.equal(resDouble.status, 409);
  assert.equal(resDouble.data.code, 'ALREADY_SUBMITTED');

  // 5) Check Level 1 leaderboard includes user, Level 2 leaderboard does not
  const lb1 = await reqJson('GET', '/api/games/sudoku/leaderboard?level=1');
  assert.equal(lb1.status, 200);
  assert.equal(lb1.data.leaderboard.length, 1);
  assert.equal(lb1.data.leaderboard[0].username, 'sudoku_tester_1');

  const lb2 = await reqJson('GET', '/api/games/sudoku/leaderboard?level=2');
  assert.equal(lb2.status, 200);
  assert.equal(lb2.data.leaderboard.length, 0);
});

test('Gợi ý báo ô sai trước, lưu loại ứng viên giữa các lần gọi và loại ván dùng gợi ý khỏi BXH', async () => {
  const reg = await reqJson('POST', '/api/register', {
    body: { username: 'sudoku_hint_user', password: 'password123' },
  });
  const token = reg.data.token;

  const started = await reqJson('POST', '/api/games/sudoku/start', {
    token,
    body: { level: 2 },
  });
  assert.equal(started.status, 200);

  const bank = loadPuzzleBank();
  const entry = bank.byId.get(started.data.puzzleId);

  // Enter a wrong digit in an empty cell -> hint must report wrong cell first!
  const gridWithError = entry.puzzle.slice();
  const emptyIdx = entry.puzzle.findIndex((v) => v === 0);
  gridWithError[emptyIdx] = (entry.solution[emptyIdx] % 9) + 1;

  const hintErr = await reqJson('POST', '/api/games/sudoku/hint', {
    token,
    body: { sessionId: started.data.sessionId, grid: gridWithError },
  });
  assert.equal(hintErr.status, 200);
  assert.equal(hintErr.data.hasWrongCells, true);
  assert.deepEqual(hintErr.data.wrongCells, [emptyIdx]);
  assert.equal(hintErr.data.usedHint, true);

  // Fix error and request hint -> returns real logical step
  const hintValid = await reqJson('POST', '/api/games/sudoku/hint', {
    token,
    body: { sessionId: started.data.sessionId, grid: entry.puzzle },
  });
  assert.equal(hintValid.status, 200);
  assert.equal(hintValid.data.hasWrongCells, false);
  assert.ok(hintValid.data.step && hintValid.data.step.explanation);

  // Complete puzzle -> saved to stats, NOT on leaderboard!
  const submitRes = await reqJson('POST', '/api/games/sudoku/submit', {
    token,
    body: { sessionId: started.data.sessionId, grid: entry.solution },
  });
  assert.equal(submitRes.status, 200);
  assert.equal(submitRes.data.usedHint, true);
  assert.equal(submitRes.data.ranked, false);
  assert.equal(submitRes.data.summary.totalSolved, 1);
  assert.equal(submitRes.data.summary.rankedSolved, 0);

  const lb2 = await reqJson('GET', '/api/games/sudoku/leaderboard?level=2');
  assert.equal(lb2.data.leaderboard.length, 0, 'Ván dùng gợi ý tuyệt đối không được vào BXH');
});

test('Chế độ khách chơi, xin gợi ý, nộp bài được nhưng không vào BXH; hỗ trợ cùng puzzleId cho 1v1 sau này', async () => {
  const bank = loadPuzzleBank();
  const chosenId = bank.byLevel[3][0].id;

  const s1 = await reqJson('POST', '/api/games/sudoku/start', {
    body: { puzzleId: chosenId },
  });
  const s2 = await reqJson('POST', '/api/games/sudoku/start', {
    body: { puzzleId: chosenId },
  });
  assert.equal(s1.status, 200);
  assert.equal(s2.status, 200);
  assert.equal(s1.data.puzzleId, chosenId);
  assert.equal(s2.data.puzzleId, chosenId);
  assert.notEqual(s1.data.sessionId, s2.data.sessionId);

  const entry = bank.byId.get(chosenId);
  const sub = await reqJson('POST', '/api/games/sudoku/submit', {
    body: { sessionId: s1.data.sessionId, grid: entry.solution },
  });
  assert.equal(sub.status, 200);
  assert.equal(sub.data.isGuest, true);
  assert.equal(sub.data.ranked, false);

  const lb3 = await reqJson('GET', '/api/games/sudoku/leaderboard?level=3');
  assert.equal(lb3.data.leaderboard.length, 0);
});

test('Chế độ tự chơi: sai tối đa 3 lượt, sai lượt thứ 4 bị thua và khóa nộp bài/gợi ý', async () => {
  const started = await reqJson('POST', '/api/games/sudoku/start', {
    body: { level: 1 },
  });
  assert.equal(started.status, 200);
  assert.equal(started.data.mistakes, 0);
  assert.equal(started.data.maxMistakes, 3);

  const bank = loadPuzzleBank();
  const entry = bank.byId.get(started.data.puzzleId);
  const emptyIdx = entry.puzzle.findIndex((v) => v === 0);
  const wrongDigit = (entry.solution[emptyIdx] % 9) + 1;
  const rightDigit = entry.solution[emptyIdx];

  // Correct move does not increment mistakes
  const okMove = await reqJson('POST', '/api/games/sudoku/move', {
    body: { sessionId: started.data.sessionId, cell: emptyIdx, digit: rightDigit },
  });
  assert.equal(okMove.status, 200);
  assert.equal(okMove.data.correct, true);
  assert.equal(okMove.data.mistakes, 0);
  assert.equal(okMove.data.failed, false);

  // Mistakes 1, 2, 3 -> still alive (failed = false)
  for (let m = 1; m <= 3; m++) {
    const res = await reqJson('POST', '/api/games/sudoku/move', {
      body: { sessionId: started.data.sessionId, cell: emptyIdx, digit: wrongDigit },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.correct, false);
    assert.equal(res.data.mistakes, m);
    assert.equal(res.data.failed, false, `Lỗi thứ ${m} chưa được thua`);
  }

  // Mistake 4 -> LOSE immediately (failed = true)
  const failMove = await reqJson('POST', '/api/games/sudoku/move', {
    body: { sessionId: started.data.sessionId, cell: emptyIdx, digit: wrongDigit },
  });
  assert.equal(failMove.status, 200);
  assert.equal(failMove.data.correct, false);
  assert.equal(failMove.data.mistakes, 4);
  assert.equal(failMove.data.failed, true, 'Sai lượt thứ 4 phải thua ngay');

  // Session sync reports failed=true and mistakes=4
  const synced = await reqJson('GET', `/api/games/sudoku/session/${started.data.sessionId}`);
  assert.equal(synced.status, 200);
  assert.equal(synced.data.failed, true);
  assert.equal(synced.data.mistakes, 4);

  // Subsequent move, hint, and submit MUST be rejected with 409 SESSION_FAILED
  const moveAfter = await reqJson('POST', '/api/games/sudoku/move', {
    body: { sessionId: started.data.sessionId, cell: emptyIdx, digit: rightDigit },
  });
  assert.equal(moveAfter.status, 409);
  assert.equal(moveAfter.data.code, 'SESSION_FAILED');

  const hintAfter = await reqJson('POST', '/api/games/sudoku/hint', {
    body: { sessionId: started.data.sessionId, grid: entry.puzzle },
  });
  assert.equal(hintAfter.status, 409);
  assert.equal(hintAfter.data.code, 'SESSION_FAILED');

  const submitAfter = await reqJson('POST', '/api/games/sudoku/submit', {
    body: { sessionId: started.data.sessionId, grid: entry.solution },
  });
  assert.equal(submitAfter.status, 409);
  assert.equal(submitAfter.data.code, 'SESSION_FAILED');
});
