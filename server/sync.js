// data/ 폴더의 변경을 커밋하고 원격으로 올린다 (DP-7).
// 저장하면 잠깐 모았다가 커밋하고, 올리기 전에는 원격의 변경을 먼저 받아서 그 위에 얹는다.

import fs from 'node:fs';
import path from 'node:path';
import { DATA_BRANCH, git, gitOk, isPublicRemote, remoteUrl } from './git.js';

// 같은 파일을 양쪽에서 바꿨을 때 더 나중 것을 택해도 되는 파일. 수집 결과와 그날의 우선순위는
// 통째로 다시 만들어지는 파일이라서 합칠 필요가 없다.
const NEWER_WINS = [/^collected\/[^/]+\.json$/, /^priority\.json$/];

function stamp(text) {
  try { const d = JSON.parse(text); return String(d.fetchedAt || d.date || ''); } catch { return ''; }
}

export class DataSync {
  constructor(dir, { commitDelayMs = 3000, pushIntervalMs = 5 * 60 * 1000, now = () => new Date() } = {}) {
    this.dir = dir;
    this.commitDelayMs = commitDelayMs;
    this.pushIntervalMs = pushIntervalMs;
    this.now = now;
    this.queue = Promise.resolve();
    this.commitTimer = null;
    this.pushTimer = null;
    this.info = { state: 'starting', message: null, lastPushedAt: null, unpushed: 0 };
  }

  /** git 작업이 서로 겹치지 않도록 한 줄로 세운다. */
  run(fn) {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => {});
    return next;
  }

  status() { return { ...this.info }; }

  async detect() {
    const top = (await git(this.dir, ['rev-parse', '--show-toplevel']).catch(() => '')).trim();
    // 데이터 폴더 자체가 git 작업 폴더일 때만 커밋한다. 코드 저장소 안의 그냥 폴더라면 건드리지 않는다.
    this.isRepo = Boolean(top) && fs.realpathSync(top) === fs.realpathSync(this.dir);
    if (!this.isRepo) { this.set('local-only', '이 데이터 폴더는 git 으로 관리되지 않아서, 파일로만 저장해요.'); return; }
    const url = await remoteUrl(this.dir);
    this.canPush = Boolean(url) && !isPublicRemote(url);
    this.noPushReason = !url ? '원격 저장소가 없어서 올리지 않아요.' : 'github.com 에는 데이터를 올리지 않아요.';
  }

  set(state, message = null) { this.info = { ...this.info, state, message }; }

  async start() {
    await this.run(async () => {
      await this.detect();
      if (!this.isRepo) return;
      await this.commit();
      await this.pullThenPush();
    }).catch((err) => this.set('error', err.message));
    if (this.isRepo && this.pushIntervalMs > 0) {
      this.pushTimer = setInterval(() => { this.syncNow().catch(() => {}); }, this.pushIntervalMs);
      this.pushTimer.unref();
    }
  }

  /** 데이터가 바뀌었다고 알린다. 잠깐 모았다가 한 번에 커밋한다. */
  touch() {
    if (!this.isRepo) return;
    if (this.info.state !== 'conflict') this.set('pending', this.info.message);
    clearTimeout(this.commitTimer);
    this.commitTimer = setTimeout(() => {
      this.run(() => this.commit()).catch((err) => this.set('error', err.message));
    }, this.commitDelayMs);
    this.commitTimer.unref();
  }

  async commit() {
    await git(this.dir, ['add', '-A']);
    if (await gitOk(this.dir, ['diff', '--cached', '--quiet'])) { await this.refresh(); return false; }
    await git(this.dir, ['commit', '--quiet', '-m', `data: ${this.now().toISOString()} 저장`]);
    await this.refresh();
    return true;
  }

  async hasUpstream() {
    return gitOk(this.dir, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${DATA_BRANCH}`]);
  }

  /** 올리지 않은 커밋 수를 세고 상태를 맞춘다. */
  async refresh() {
    if (this.info.state === 'conflict') return;
    const range = (await this.hasUpstream()) ? `origin/${DATA_BRANCH}..HEAD` : 'HEAD';
    const unpushed = Number((await git(this.dir, ['rev-list', '--count', range]).catch(() => '0')).trim()) || 0;
    this.info.unpushed = unpushed;
    if (!this.canPush) this.set('no-push', this.noPushReason);
    else this.set(unpushed ? 'pending' : 'synced', null);
  }

  /** 원격의 변경을 받아서 내 커밋을 그 위에 얹는다. 합칠 수 없으면 false. */
  async pull() {
    await git(this.dir, ['fetch', 'origin', `+refs/heads/${DATA_BRANCH}:refs/remotes/origin/${DATA_BRANCH}`]).catch((err) => {
      // 원격에 아직 브랜치가 없는 것은 오류가 아니다. 처음 올릴 때 생긴다.
      if (!/couldn't find remote ref|no such ref/i.test(err.stderr)) throw err;
    });
    if (!(await this.hasUpstream())) return true;
    if (await gitOk(this.dir, ['rebase', `origin/${DATA_BRANCH}`])) return true;
    for (let i = 0; i < 200; i += 1) {
      const files = (await git(this.dir, ['diff', '--name-only', '--diff-filter=U'])).split('\n').filter(Boolean);
      const hard = files.filter((f) => !NEWER_WINS.some((re) => re.test(f)));
      if (hard.length) {
        await git(this.dir, ['rebase', '--abort']);
        this.set('conflict', `다른 기기에서 고친 내용과 겹쳐서 합치지 못했어요: ${hard.join(', ')}. 내 변경은 이 PC 에 그대로 있고, 올리지는 않았어요.`);
        return false;
      }
      for (const f of files) {
        // 얹는 중에는 2번이 원격 쪽, 3번이 내 커밋 쪽이다.
        const theirs = await git(this.dir, ['show', `:2:${f}`]).catch(() => '');
        const mine = await git(this.dir, ['show', `:3:${f}`]).catch(() => '');
        fs.writeFileSync(path.join(this.dir, f), stamp(mine) > stamp(theirs) ? mine : theirs);
        await git(this.dir, ['add', '--', f]);
      }
      // 고른 결과가 원격과 같아서 남는 변경이 없으면 그 커밋은 건너뛴다.
      const empty = await gitOk(this.dir, ['diff', '--cached', '--quiet']);
      await gitOk(this.dir, ['rebase', empty ? '--skip' : '--continue']);
      // 얹을 커밋이 더 남아 있으면 다음 커밋에서 다시 겹칠 수 있으므로, 끝났는지 보고 되풀이한다.
      const gitDir = await this.gitDir();
      if (!fs.existsSync(path.join(gitDir, 'rebase-merge')) && !fs.existsSync(path.join(gitDir, 'rebase-apply'))) return true;
    }
    await git(this.dir, ['rebase', '--abort']).catch(() => {});
    this.set('conflict', '합치는 일이 끝나지 않아서 멈췄어요. 내 변경은 이 PC 에 그대로 있어요.');
    return false;
  }

  async gitDir() {
    return path.resolve(this.dir, (await git(this.dir, ['rev-parse', '--git-dir'])).trim());
  }

  async pullThenPush() {
    if (!this.canPush) { await this.refresh(); return; }
    try {
      if (this.info.state === 'conflict') this.info.state = 'pending';
      if (!(await this.pull())) return;
      await git(this.dir, ['push', '--quiet', 'origin', `HEAD:refs/heads/${DATA_BRANCH}`]);
      await git(this.dir, ['fetch', 'origin', `+refs/heads/${DATA_BRANCH}:refs/remotes/origin/${DATA_BRANCH}`]);
      this.info.lastPushedAt = this.now().toISOString();
      await this.refresh();
    } catch (err) {
      await this.refresh().catch(() => {});
      // 원격에 닿지 못해도 내 PC 의 커밋은 남아 있다. 다음 주기에 다시 올린다.
      this.set('offline', `원격에 올리지 못했어요. 다음에 다시 시도해요. (${err.message.split('\n')[0]})`);
    }
  }

  /** 지금 바로 커밋하고 올린다. 화면의 버튼과 주기 작업, 종료할 때 쓴다. */
  syncNow() {
    clearTimeout(this.commitTimer);
    return this.run(async () => {
      if (!this.isRepo) return this.status();
      await this.commit();
      await this.pullThenPush();
      return this.status();
    });
  }

  async stop() {
    clearInterval(this.pushTimer);
    clearTimeout(this.commitTimer);
    await this.syncNow().catch(() => {});
  }
}
