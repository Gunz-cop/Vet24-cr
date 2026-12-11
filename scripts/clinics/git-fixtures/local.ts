import {spawnSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, dirname, join, sep} from 'node:path';
import {verifyCommittedClinic, type GitTreeEntry} from '../plan-simulated-git-objects.ts';
import type {GitFixturePlan, GitTarget} from './ports.ts';
import {GitFixtureFault} from './fault.ts';

const baseRef = 'refs/heads/fixture-base';
const refPattern = /^refs\/heads\/vet24-sim-[a-f0-9]{64}$/;
const oid = /^[a-f0-9]{40}$/;
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const dispatchMark = 'vet24-fixture-dispatch';
const privateMarker = /PRIVATE[_-]MARKER/i;
const receiptRef = (ref: string) => ref.replace('refs/heads/', 'refs/vet24-fixture-receipts/');
const hash = (kind: string, bytes: Uint8Array) => createHash('sha1')
  .update(kind + ' ' + bytes.byteLength + '\0').update(bytes).digest('hex');

function git(directory: string, args: string[], input?: Uint8Array | string) {
  return spawnSync('git', ['--no-replace-objects', '-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: directory, input: typeof input === 'string' ? Buffer.from(input) : input, timeout: 5000, maxBuffer: 11 * 1024 * 1024,
    env: {PATH: process.env.PATH, LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: ''} as unknown as NodeJS.ProcessEnv,
  });
}

function checked(directory: string, args: string[], input?: Uint8Array | string) {
  const result = git(directory, args, input);
  if (result.status !== 0) throw new GitFixtureFault('unavailable');
  return result.stdout;
}

function fixtureTarget(directory: string, fixtureId: string, beforeRefTransaction?: () => Promise<void>): GitTarget {
  function bytes(kind: string, sha: string) {
    const output = checked(directory, ['cat-file', kind, sha]);
    if (hash(kind, output) !== sha) throw new GitFixtureFault('integrity');
    return output;
  }

  function observe(ref: string) {
    if (!refPattern.test(ref)) throw new GitFixtureFault('integrity');
    const rows = checked(directory, ['for-each-ref', '--format=%(refname) %(objectname) %(symref)', baseRef, ref, receiptRef(ref)])
      .toString('utf8').trimEnd().split('\n');
    const refs = new Map<string, string>();
    for (const row of rows.filter(Boolean)) {
      const [name, sha, symbolic] = row.split(' ');
      if (!oid.test(sha) || symbolic) throw new GitFixtureFault('integrity');
      refs.set(name, sha);
    }
    const receipt = receiptRef(ref);
    const namespaceConflict = [...refs.keys()].some(name => name.startsWith(ref + '/') || name.startsWith(receipt + '/'));
    return {base: refs.get(baseRef) ?? null, tip: refs.get(ref) ?? null, receipt: refs.get(receipt) ?? null,
      ...(namespaceConflict ? {namespaceConflict: true as const} : {})};
  }

  function requireUnoccupied(plan: GitFixturePlan) {
    const initial = observe(plan.ref);
    if (initial.base !== plan.baseCommit || initial.tip || initial.receipt || initial.namespaceConflict) {
      throw new GitFixtureFault('conflict');
    }
    // for-each-ref omits dangling symrefs. They still occupy the name.
    for (const ref of [plan.ref, receiptRef(plan.ref)]) {
      const result = git(directory, ['symbolic-ref', '--quiet', ref]);
      if (result.status === 0) throw new GitFixtureFault('conflict');
      if (result.status !== 1) throw new GitFixtureFault('unavailable');
    }
  }

  function plannedObjects(plan: GitFixturePlan) {
    const objects = [
      {kind: 'blob', sha: plan.blob.sha, bytes: Buffer.from(plan.blob.bytes)},
      ...Array.from(plan.objects.trees, ([sha, bytes]) => ({kind: 'tree', sha, bytes: Buffer.from(bytes)})),
      {kind: 'commit', sha: plan.objects.commitSha, bytes: Buffer.from(plan.objects.commitBytes)},
    ];
    // Prevalidate the entire batch before handing any bytes to Git.
    if (objects.some(o => !oid.test(o.sha) || privateMarker.test(Buffer.from(o.bytes).toString('utf8')) ||
      hash(o.kind, o.bytes) !== o.sha)) throw new GitFixtureFault('integrity');
    return objects;
  }

  return {
    fixtureId,
    async readBase(slug) {
      if (slug.length > 160 || !slugPattern.test(slug)) throw new GitFixtureFault('integrity');
      const head = checked(directory, ['for-each-ref', '--format=%(objectname) %(symref)', baseRef])
        .toString().trim();
      if (!oid.test(head)) throw new GitFixtureFault('integrity');
      const baseCommitBytes = bytes('commit', head);
      const manifest = checked(directory, ['ls-tree', '-rz', '--full-tree', head]);
      const text = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(manifest);
      const baseEntries = text.split('\0').filter(Boolean).map(row => {
        const match = /^(100644|100755|120000|160000) (?:blob|commit) ([a-f0-9]{40})\t(.+)$/s.exec(row);
        if (!match) throw new GitFixtureFault('integrity');
        return {mode: match[1], sha: match[2], path: match[3]} as GitTreeEntry;
      });
      const leaf = baseEntries.find(entry => entry.path === 'src/content/clinicas/' + slug + '.md');
      if (!leaf || leaf.mode !== '100644') throw new GitFixtureFault('integrity');
      const base = {slug, baseCommit: head, blobSha: leaf.sha, bytes: bytes('blob', leaf.sha), baseCommitBytes, baseEntries};
      if (!verifyCommittedClinic({...base, snapshot: base})) throw new GitFixtureFault('integrity');
      return base;
    },
    async stageObjects(plan, beforeWrite) {
      requireUnoccupied(plan);
      const objects = plannedObjects(plan);
      for (const object of objects) {
        await beforeWrite();
        try {
          const written = checked(directory, ['hash-object', '-t', object.kind, '-w', '--stdin'], object.bytes).toString().trim();
          if (written !== object.sha || !bytes(object.kind, written).equals(object.bytes)) {
            throw new GitFixtureFault('integrity', 'objects_possible');
          }
        } catch (error) {
          if (error instanceof GitFixtureFault && error.kind === 'integrity') throw error;
          // A failed write or readback may have left loose objects, including on the first write.
          throw new GitFixtureFault('outcome_unknown', 'objects_possible');
        }
      }
    },
    async stageRef(plan) {
      if (!refPattern.test(plan.ref) || !oid.test(plan.baseCommit) || !oid.test(plan.objects.commitSha)) {
        throw new GitFixtureFault('integrity');
      }
      requireUnoccupied(plan);
      if (await this.observeObjects(plan) !== 'verified') throw new GitFixtureFault('integrity');
      const input = 'start\n' +
        'verify ' + baseRef + ' ' + plan.baseCommit + '\n' +
        'create ' + plan.ref + ' ' + plan.objects.commitSha + '\n' +
        'create ' + receiptRef(plan.ref) + ' ' + plan.objects.commitSha + '\n' +
        'prepare\ncommit\n';
      await beforeRefTransaction?.();
      const result = git(directory, ['update-ref', '--stdin', '--no-deref'], input);
      if (result.status === 0 && result.stdout.toString() === 'start: ok\nprepare: ok\ncommit: ok\n') return;
      if (result.stdout.toString() === 'start: ok\n' && /fatal: prepare: .* (already exists|but expected [a-f0-9]{40}|is missing)\b/.test(result.stderr.toString())) {
        throw new GitFixtureFault('conflict');
      }
      throw new GitFixtureFault('outcome_unknown', 'ref_possible');
    },
    async dispatchClaimed() {
      // Whatever it holds, a mark that exists is spent. Only a proven absence means unspent.
      try { readFileSync(join(directory, dispatchMark)); return true; }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw new GitFixtureFault('unavailable');
      }
    },
    async claimDispatch(operationId) {
      try { writeFileSync(join(directory, dispatchMark), operationId, {flag: 'wx'}); return true; }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
        throw new GitFixtureFault('outcome_unknown');
      }
    },
    async observe(ref) {
      return observe(ref);
    },
    async observeObjects(plan) {
      for (const object of plannedObjects(plan)) {
        const result = git(directory, ['cat-file', '--batch-check=%(objecttype) %(objectname)'], object.sha + '\n');
        if (result.status !== 0) throw new GitFixtureFault('unavailable');
        const status = result.stdout.toString().trim();
        if (status === object.sha + ' missing') return 'incomplete';
        if (status !== object.kind + ' ' + object.sha || !bytes(object.kind, object.sha).equals(object.bytes)) {
          throw new GitFixtureFault('integrity');
        }
      }
      return 'verified';
    },
  };
}

/** Builds a new bare repository from public fixture bytes. The coordinator cannot point Git at a checkout. */
export function createLocalGitFixture(slug: string, publicFixture: Uint8Array, beforeRefTransaction?: () => Promise<void>) {
  if (slug.length > 160 || !slugPattern.test(slug) || publicFixture.byteLength > 256 * 1024 ||
    privateMarker.test(Buffer.from(publicFixture).toString('utf8'))) throw new GitFixtureFault('integrity');
  const directory = mkdtempSync(join(realpathSync(tmpdir()), 'vet24-h38-'));
  try {
    checked(directory, ['init', '--bare', '--template=', '--object-format=sha1', '--ref-format=reftable', '--initial-branch=fixture-base']);
    const blob = checked(directory, ['hash-object', '-w', '--stdin'], publicFixture).toString().trim();
    const tree = (input: string) => checked(directory, ['mktree'], input).toString().trim();
    const clinics = tree('100644 blob ' + blob + '\t' + slug + '.md\n');
    const content = tree('040000 tree ' + clinics + '\tclinicas\n');
    const src = tree('040000 tree ' + content + '\tcontent\n');
    const root = tree('040000 tree ' + src + '\tsrc\n');
    const commit = checked(directory, ['hash-object', '-t', 'commit', '-w', '--stdin'],
      'tree ' + root + '\nauthor Fixture <fixture@example.invalid> 0 +0000\n' +
      'committer Fixture <fixture@example.invalid> 0 +0000\n\nPublic fixture base\n').toString().trim();
    checked(directory, ['update-ref', baseRef, commit]);
    const fixtureId = randomUUID();
    writeFileSync(join(directory, 'vet24-fixture-id'), fixtureId, {flag: 'wx'});
    return {directory, target: fixtureTarget(directory, fixtureId, beforeRefTransaction), dispose: () => rmSync(directory, {recursive: true, force: true})};
  } catch (error) {
    rmSync(directory, {recursive: true, force: true});
    throw error;
  }
}

/** The locator is an already-created fixture directory, retained across executor restarts. */
export function reopenLocalGitFixture(directory: string): GitTarget {
  if (!/^vet24-h38-[a-zA-Z0-9]{6}$/.test(basename(directory)) || dirname(directory) !== realpathSync(tmpdir()) ||
    realpathSync(directory) !== directory ||
    checked(directory, ['rev-parse', '--absolute-git-dir', '--is-bare-repository', '--show-object-format', '--show-ref-format'])
      // Git prints '/' on every platform; node:path uses the native separator.
      .toString().replaceAll('/', sep) !==
      directory + '\ntrue\nsha1\nreftable\n' ||
    existsSync(join(directory, 'objects/info/alternates')) ||
    checked(directory, ['remote']).length !== 0) throw new GitFixtureFault('integrity');
  const fixtureId = readFileSync(join(directory, 'vet24-fixture-id'), 'utf8');
  if (!/^[a-f0-9-]{36}$/.test(fixtureId)) throw new GitFixtureFault('integrity');
  return fixtureTarget(directory, fixtureId);
}
