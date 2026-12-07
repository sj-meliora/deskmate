// git 명령을 실행하는 얇은 도우미. 외부 패키지 없이 git 실행 파일을 직접 부른다 (DP-3).

import { execFile } from 'node:child_process';

export const DATA_BRANCH = 'data';

export class GitError extends Error {
  constructor(args, code, stderr) {
    super(`git ${args.join(' ')} 실패: ${String(stderr || '').trim() || `종료 코드 ${code}`}`);
    this.code = code;
    this.stderr = String(stderr || '');
  }
}

/** git 을 실행하고 표준 출력을 돌려준다. 실패하면 GitError 를 던진다. */
export function git(cwd, args, { timeout = 30000, env = {} } = {}) {
  return new Promise((resolve, reject) => {
    execFile('git', args, {
      cwd,
      timeout,
      maxBuffer: 16 * 1024 * 1024,
      // 암호를 묻는 창이 떠서 서버가 멈추지 않도록, 물어야 하는 상황이면 바로 실패하게 한다.
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', ...env },
    }, (err, stdout, stderr) => {
      if (err) reject(new GitError(args, err.code, stderr || err.message));
      else resolve(stdout);
    });
  });
}

/** 실패해도 던지지 않고 성공 여부만 알려준다. */
export async function gitOk(cwd, args, opts) {
  try { await git(cwd, args, opts); return true; } catch { return false; }
}

/**
 * 원격이 github.com 인지 본다. 거기에는 실제 데이터를 올리지 않는다 (C-1).
 * https://github.com/a/b.git, git@github.com:a/b.git, ssh://git@github.com/a/b 를 모두 알아본다.
 */
export function isPublicRemote(url) {
  const text = String(url || '').trim();
  const m = text.match(/^[a-z+]+:\/\/(?:[^@/]+@)?([^/:]+)/i) || text.match(/^(?:[^@/]+@)?([^/:]+):/);
  const host = m ? m[1].toLowerCase() : '';
  return host === 'github.com' || host === 'www.github.com';
}

export async function remoteUrl(cwd, remote = 'origin') {
  try { return (await git(cwd, ['remote', 'get-url', remote])).trim(); } catch { return null; }
}
