import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  assertAlignedReleaseVersions,
  parseReleaseArguments,
  parseRemoteTagTarget,
  publishFetchArguments,
  releaseBranchName,
  releaseCommitArguments,
  releaseVersionFromSubject,
  resolveReleaseVersion,
  selectReleaseCommit,
} from './release.mjs';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);

describe('protected-main release workflow', () => {
  it('keeps release workspace manifests and lockfile metadata aligned', () => {
    const lock = JSON.parse(
      readFileSync(path.join(repoRoot, 'package-lock.json'), 'utf8')
    );
    for (const directory of [
      '',
      'src/ax',
      'src/aisdk',
      'src/aws-bedrock',
      'src/tools',
      'src/examples',
    ]) {
      const manifest = JSON.parse(
        readFileSync(path.join(repoRoot, directory, 'package.json'), 'utf8')
      );
      expect(lock.packages[directory].version, directory).toBe(
        manifest.version
      );
      expect(lock.packages[directory].dependencies, directory).toEqual(
        manifest.dependencies
      );
    }
  });

  it('bumps the examples Bedrock dependency with its provider package', () => {
    const config = JSON.parse(
      readFileSync(
        path.join(repoRoot, 'src/aws-bedrock/.release-it.json'),
        'utf8'
      )
    );
    expect(config.plugins['@release-it/bumper'].out).toContainEqual({
      file: '../examples/package.json',
      path: ['dependencies.@ax-llm/ax-ai-aws-bedrock'],
    });
  });

  it.each([
    ['24.0.5', 'patch', '24.0.6'],
    ['24.0.5', 'minor', '24.1.0'],
    ['24.0.5', 'major', '25.0.0'],
    ['24.0.5', '24.2.3', '24.2.3'],
  ])('resolves %s with %s to %s', (current, increment, expected) => {
    expect(resolveReleaseVersion(current, increment)).toBe(expected);
  });

  it.each(['24.0.5', '23.9.9', 'next', '24.0.6-rc.1'])(
    'rejects non-increasing or unsupported release target %s',
    (target) => {
      expect(() => resolveReleaseVersion('24.0.5', target)).toThrow();
    }
  );

  it('requires every publishable package to share one version', () => {
    expect(assertAlignedReleaseVersions({ root: '24.0.6', ax: '24.0.6' })).toBe(
      '24.0.6'
    );
    expect(() =>
      assertAlignedReleaseVersions({ root: '24.0.6', ax: '24.0.5' })
    ).toThrow(/not aligned/);
  });

  it('uses a version-specific protected release branch', () => {
    expect(releaseBranchName('24.0.6')).toBe('codex/release-24-0-6');
  });

  it('writes one changelog entry from the last tag to the release version', () => {
    const cwd = mkdtempSync(path.join(tmpdir(), 'ax-release-test-'));
    const git = (...args) =>
      execFileSync('git', args, { cwd, encoding: 'utf8' });
    const changelogPath = path.join(cwd, 'CHANGELOG.md');
    const manifestPath = path.join(cwd, 'package.json');
    const repository = 'https://github.com/ax-llm/ax';

    try {
      git('init', '--initial-branch=main');
      git('config', 'user.name', 'Release Test');
      git('config', 'user.email', 'release-test@example.com');
      git('config', 'core.hooksPath', path.join(cwd, 'hooks-disabled'));
      git('remote', 'add', 'origin', repository);
      // Give release-it a local fetch target while preserving the link host.
      git('config', `url.${pathToFileURL(cwd).href}.insteadOf`, repository);
      copyFileSync(
        path.join(repoRoot, '.release-it.json'),
        path.join(cwd, '.release-it.json')
      );
      symlinkSync(
        path.join(repoRoot, 'node_modules'),
        path.join(cwd, 'node_modules'),
        'junction'
      );
      writeFileSync(path.join(cwd, '.gitignore'), 'node_modules\n');
      writeFileSync(
        manifestPath,
        '{"name":"ax-release-test","version":"1.2.3"}\n'
      );
      writeFileSync(
        changelogPath,
        `# Changelog\n\n## [1.2.3](${repository}/compare/1.2.2...1.2.3)\n`
      );
      git('add', '.');
      git('commit', '-m', 'chore: release v1.2.2');
      git('tag', '1.2.2');
      git('commit', '--allow-empty', '-m', 'fix: previous release change');
      git('tag', '1.2.3');
      git('commit', '--allow-empty', '-m', 'fix: upcoming release change');
      git('switch', '--create', releaseBranchName('1.2.4'));
      writeFileSync(
        manifestPath,
        '{"name":"ax-release-test","version":"1.2.4"}\n'
      );

      execFileSync('npm', releaseCommitArguments('1.2.4'), { cwd });

      const notes = readFileSync(changelogPath, 'utf8');
      expect(notes).toContain(
        `## [1.2.4](${repository}/compare/1.2.3...1.2.4)`
      );
      expect(notes.match(/^## \[/gm)).toHaveLength(2);
      expect(notes).toContain('upcoming release change');
      expect(notes).not.toContain('previous release change');
      expect(git('log', '-1', '--format=%s').trim()).toBe(
        'chore: release v1.2.4'
      );
      expect(git('tag', '--list').trim()).toBe('1.2.2\n1.2.3');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }, 15_000);

  it.each([
    ['chore: release v24.0.11', '24.0.11'],
    ['chore: release v24.0.11 (#614)', '24.0.11'],
    ['fix: release v24.0.11', null],
    ['chore: release v24.0.11 unexpectedly', null],
    ['chore: release v24.0.11-rc.1', null],
  ])('extracts a release version from %j', (subject, expected) => {
    expect(releaseVersionFromSubject(subject)).toBe(expected);
  });

  it('resolves a missed historical release commit unambiguously', () => {
    expect(
      selectReleaseCommit('24.0.9', [
        { sha: 'newer', subject: 'chore: release v24.0.10 (#613)' },
        { sha: 'release', subject: 'chore: release v24.0.9 (#611)' },
        { sha: 'feature', subject: 'feat: something else' },
      ])
    ).toBe('release');
    expect(() => selectReleaseCommit('24.0.8', [])).toThrow(/not present/);
    expect(() =>
      selectReleaseCommit('24.0.9', [
        { sha: 'one', subject: 'chore: release v24.0.9 (#611)' },
        { sha: 'two', subject: 'chore: release v24.0.9' },
      ])
    ).toThrow(/multiple commits/);
  });

  it('resolves annotated and lightweight remote tags to their release commit', () => {
    expect(
      parseRemoteTagTarget(
        [
          'tag-object refs/tags/24.0.6',
          'release-commit refs/tags/24.0.6^{}',
        ].join('\n'),
        '24.0.6'
      )
    ).toBe('release-commit');
    expect(
      parseRemoteTagTarget('release-commit refs/tags/24.0.6', '24.0.6')
    ).toBe('release-commit');
    expect(parseRemoteTagTarget('', '24.0.6')).toBeNull();
  });

  it('parses only the guarded release phases', () => {
    expect(parseReleaseArguments(['prepare', 'minor'])).toEqual({
      mode: 'prepare',
      value: 'minor',
    });
    expect(parseReleaseArguments(['publish', '24.0.6'])).toEqual({
      mode: 'publish',
      value: '24.0.6',
    });
    expect(parseReleaseArguments(['publish-merged', 'a'.repeat(40)])).toEqual({
      mode: 'publish-merged',
      value: 'a'.repeat(40),
    });
    expect(() => parseReleaseArguments(['publish-merged'])).toThrow(
      /requires a SHA/
    );
    expect(() => parseReleaseArguments(['ship'])).toThrow(/Usage/);
  });

  it('does not fetch unrelated historical tags before publishing', () => {
    expect(publishFetchArguments()).toEqual([
      'fetch',
      '--prune',
      'origin',
      'main',
    ]);
    expect(publishFetchArguments()).not.toContain('--tags');
  });

  it('cannot tag, push main, or publish from release-it directly', () => {
    const config = JSON.parse(
      readFileSync(path.join(repoRoot, '.release-it.json'), 'utf8')
    );
    expect(config.git).toMatchObject({
      push: false,
      requireBranch: 'codex/release-*',
      requireUpstream: false,
      tag: false,
    });
    expect(config.github.release).toBe(false);
  });

  it('routes maintainer commands through the guarded workflow', () => {
    const manifest = JSON.parse(
      readFileSync(path.join(repoRoot, 'package.json'), 'utf8')
    );
    expect(manifest.scripts.release).toBe('node scripts/release.mjs prepare');
    expect(manifest.scripts['release:publish']).toBe(
      'node scripts/release.mjs publish'
    );
  });

  it('publishes merged release commits after successful main CI', () => {
    const workflow = readFileSync(
      path.join(repoRoot, '.github', 'workflows', 'release-publish.yml'),
      'utf8'
    );
    expect(workflow).toContain('workflow_run:');
    expect(workflow).toContain("workflows: ['Build and Test']");
    expect(workflow).toContain('branches: [main]');
    expect(workflow).toContain(
      "github.event.workflow_run.conclusion == 'success'"
    );
    expect(workflow).toContain("github.event.workflow_run.event == 'push'");
    expect(workflow).toContain('actions: write');
    expect(workflow).toContain('contents: write');
    expect(workflow).toContain(
      'node scripts/release.mjs publish-merged "$RELEASE_SHA"'
    );
  });
});
