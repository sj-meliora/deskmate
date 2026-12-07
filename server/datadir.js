// 데이터 폴더를 정한다 (DP-5).
// data/ 폴더가 있으면 그것을 쓰고, 없으면 원격의 data 브랜치를 펼친다.
// 원격에도 없으면 sample/ 을 임시 폴더에 복사해서 쓴다. 이때 바꾼 내용은 저장소에 남지 않는다.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_BRANCH, git, gitOk, isPublicRemote, remoteUrl } from './git.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const PUBLIC_REFUSAL = '이 저장소의 원격은 github.com 이에요. 거기에는 실제 데이터를 올리지 않기로 했기 때문에(C-1) 데이터 브랜치를 만들지 않아요. 사내로 옮긴 뒤에 실행해 주세요.';

function useSample(root, reason) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deskmate-sample-'));
  fs.cpSync(path.join(root, 'sample'), tmp, { recursive: true });
  return { dir: tmp, mode: 'sample', reason };
}

/** 원격에 data 브랜치가 있으면 data/ 폴더에 펼친다. 펼쳤으면 true. */
async function attachRemoteData(root, dataDir) {
  const url = await remoteUrl(root);
  if (!url || isPublicRemote(url)) return false;
  if (!(await gitOk(root, ['ls-remote', '--exit-code', '--heads', 'origin', DATA_BRANCH], { timeout: 15000 }))) return false;
  await git(root, ['fetch', 'origin', `+refs/heads/${DATA_BRANCH}:refs/remotes/origin/${DATA_BRANCH}`]);
  await git(root, ['worktree', 'prune']);
  const hasLocal = await gitOk(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${DATA_BRANCH}`]);
  if (hasLocal) await git(root, ['worktree', 'add', dataDir, DATA_BRANCH]);
  else await git(root, ['worktree', 'add', '--track', '-b', DATA_BRANCH, dataDir, `origin/${DATA_BRANCH}`]);
  return true;
}

export async function resolveDataDir({ env = process.env, root = ROOT } = {}) {
  if (env.DESKMATE_DATA) return { dir: path.resolve(env.DESKMATE_DATA), mode: 'data' };
  const dataDir = path.join(root, 'data');
  if (fs.existsSync(dataDir)) return { dir: dataDir, mode: 'data' };
  try {
    if (await attachRemoteData(root, dataDir)) return { dir: dataDir, mode: 'data', attached: true };
  } catch (err) {
    // 펼치다 실패하면 데이터 없이 시작하지 않고, 이유를 알리면서 샘플로 연다.
    return useSample(root, `데이터 브랜치를 펼치지 못했어요. ${err.message}`);
  }
  return useSample(root, null);
}

/**
 * data 브랜치를 처음 만든다. 코드와 이력을 공유하지 않는 빈 브랜치를 만들고 data/ 에 펼친다.
 * 앱이 알아서 부르지 않고, 사람이 명령으로 직접 실행한다 (DP-5).
 */
export async function initData({ root = ROOT } = {}) {
  const dataDir = path.join(root, 'data');
  if (isPublicRemote(await remoteUrl(root))) throw new Error(PUBLIC_REFUSAL);
  if (fs.existsSync(dataDir)) throw new Error('data/ 폴더가 이미 있어요.');
  if (await gitOk(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${DATA_BRANCH}`])) throw new Error(`${DATA_BRANCH} 브랜치가 이미 있어요. 앱을 실행하면 data/ 폴더에 펼쳐져요.`);
  if (await gitOk(root, ['ls-remote', '--exit-code', '--heads', 'origin', DATA_BRANCH], { timeout: 15000 })) throw new Error(`원격에 ${DATA_BRANCH} 브랜치가 이미 있어요. 앱을 실행하면 data/ 폴더에 펼쳐져요.`);

  // 어느 버전의 git 에서나 되도록, 폴더를 먼저 펼친 뒤에 그 안에서 빈 브랜치로 바꾼다.
  await git(root, ['worktree', 'add', '--detach', dataDir, 'HEAD']);
  await git(dataDir, ['checkout', '--orphan', DATA_BRANCH]);
  await git(dataDir, ['rm', '-rf', '--quiet', '.']);
  for (const name of fs.readdirSync(dataDir)) if (name !== '.git') fs.rmSync(path.join(dataDir, name), { recursive: true, force: true });

  fs.writeFileSync(path.join(dataDir, 'config.json'), '{}\n');
  fs.writeFileSync(path.join(dataDir, 'todos.json'), `${JSON.stringify({ todos: [], focus: {} }, null, 2)}\n`);
  // 이력은 한 줄에 사건 하나를 덧붙이는 파일이라서, 양쪽에서 덧붙인 줄을 git 이 모두 남기게 한다 (DP-7).
  fs.writeFileSync(path.join(dataDir, '.gitattributes'), 'history.jsonl merge=union\n');
  await git(dataDir, ['add', '-A']);
  await git(dataDir, ['commit', '--quiet', '-m', 'data: 데이터 브랜치 시작']);
  return dataDir;
}
