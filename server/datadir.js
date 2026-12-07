// 데이터 폴더를 정한다 (DP-5).
// data/ 폴더가 있으면 그것을 쓰고, 없으면 sample/ 을 임시 폴더에 복사해서 쓴다.
// 샘플로 동작할 때 바꾼 내용은 저장소에 남지 않는다.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function resolveDataDir({ env = process.env, root = ROOT } = {}) {
  if (env.DESKMATE_DATA) return { dir: path.resolve(env.DESKMATE_DATA), mode: 'data' };
  const dataDir = path.join(root, 'data');
  if (fs.existsSync(dataDir)) return { dir: dataDir, mode: 'data' };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deskmate-sample-'));
  fs.cpSync(path.join(root, 'sample'), tmp, { recursive: true });
  return { dir: tmp, mode: 'sample' };
}
