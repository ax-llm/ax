#!/usr/bin/env node

// Checks every ax-step/1 step server against the Python client
// (axllm.train.remote.RemoteAgent), with no model calls.
//
// scripts/step-server-check/servers.json lists the servers. For each one this
// starts its command, waits for it to print `AX_STEP_URL=<url>` on stdout,
// runs scripts/step-server-check/client_test.py against that URL, and stops
// the server. Each `negative_controls` entry is a deliberately broken server:
// the client test must fail against it, or the check fails, because a test
// that cannot fail proves nothing.
//
// To add a server, append one entry to `servers`:
//
//   { "name": "java", "command": ["..."], "cwd": "optional/dir", "env": {} }
//
// `command` runs from `cwd` (the repo root when omitted) with `env` added to
// the environment. The server must:
// - listen on 127.0.0.1 (any free port) and print `AX_STEP_URL=http://...`
//   on stdout once it serves, and stop on SIGTERM;
// - serve the scripted agent every server here serves: signature
//   `question:string -> answer:string`, directResponse off, functionDiscovery
//   off, trained stages ["executor"], capacity 2, a timeout of a minute or
//   more;
// - run it through the server's run function (StepOptions.Run, `run`), which
//   forwards the agent with the options it is given, scores 1 when `answer`
//   equals the example's and 0 otherwise, and returns the info
//   `{"passed": <bool>, "grade": {"exact": <1 or 0>}}`; for an example with
//   `"decide": true` it returns at once, before any model call, with score 1
//   and info `{"passed": true, "decided_at_reset": true}` (graded at reset);
// - serve the examples `[{"question": "What is 2 + 3?", "answer": "5"}]` at
//   GET /step/examples;
// - answer the other stages with a scripted support model: the distiller
//   with `<Code Field Title>: final("Answer the question", {})` (awaited in
//   JavaScript), the responder with `Answer: <n>`, where n is the last number
//   after an `answer` key in the responder's prompt. Its runtime must run
//   `final("answer", {"answer": "5"})` (awaited in JavaScript).
//
// Usage:
//   node scripts/step-server-check.mjs                 # every server and control
//   node scripts/step-server-check.mjs --only go,python
//   node scripts/step-server-check.mjs --no-negative-control

import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const checkDir = path.join(scriptDir, 'step-server-check');
const STARTUP_MS = 5 * 60_000;
const CLIENT_MS = 5 * 60_000;

function parseArgs(argv) {
  const args = { only: undefined, negative: true, python: 'python3' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--only') args.only = new Set(argv[++i]?.split(','));
    else if (arg === '--no-negative-control') args.negative = false;
    else if (arg === '--python') args.python = argv[++i];
    else throw new Error(`unknown argument ${arg}`);
  }
  return args;
}

function start(entry) {
  const [command, ...rest] = entry.command;
  const child = spawn(command, rest, {
    cwd: path.resolve(repoRoot, entry.cwd ?? '.'),
    env: { ...process.env, ...(entry.env ?? {}) },
    // Its own process group, so stopping it also stops what it started
    // (`go run` runs the server as a child).
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  const url = new Promise((resolve, reject) => {
    let pending = '';
    const timer = setTimeout(
      () => reject(new Error(`no AX_STEP_URL within ${STARTUP_MS / 1000}s`)),
      STARTUP_MS
    );
    child.stdout.on('data', (chunk) => {
      log += chunk;
      pending += chunk;
      const match = pending.match(/^AX_STEP_URL=(\S+)$/m);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    child.stderr.on('data', (chunk) => {
      log += chunk;
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      reject(new Error(`exited (${signal ?? code}) before AX_STEP_URL`));
    });
  });
  const exited = new Promise((resolve) => child.on('exit', resolve));
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {}
    const timer = setTimeout(() => {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {}
    }, 10_000);
    await exited;
    clearTimeout(timer);
  };
  return { url, stop, log: () => log };
}

function runClient(url, python, backend, envUrl) {
  const result = spawnSync(
    python,
    [path.join(checkDir, 'client_test.py'), '-v'],
    {
      cwd: repoRoot,
      env: {
        ...process.env,
        AX_STEP_URL: url,
        AX_STEP_ENV_URL: envUrl ?? '',
        AX_STEP_BACKEND: backend,
        PYTHONPATH: path.join(repoRoot, 'packages', 'python'),
      },
      encoding: 'utf8',
      timeout: CLIENT_MS,
    }
  );
  return {
    passed: result.status === 0,
    output: `${result.stdout ?? ''}${result.stderr ?? ''}${result.error ? String(result.error) : ''}`,
  };
}

async function check(entry, python) {
  const server = start(entry);
  try {
    const url = await server.url;
    // Hosts without a path router start a second loopback listener before the main one.
    const envUrl = server.log().match(/^AX_STEP_ENV_URL=(\S+)$/m)?.[1];
    return {
      ...runClient(url, python, entry.name, envUrl),
      serverLog: server.log(),
    };
  } catch (error) {
    return {
      passed: false,
      startFailed: true,
      output: String(error?.message ?? error),
      serverLog: server.log(),
    };
  } finally {
    await server.stop();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const manifest = JSON.parse(
    readFileSync(path.join(checkDir, 'servers.json'), 'utf8')
  );
  const pick = (entries = []) =>
    entries.filter((entry) => !args.only || args.only.has(entry.name));
  const servers = pick(manifest.servers);
  const controls = args.negative ? pick(manifest.negative_controls) : [];
  if (servers.length + controls.length === 0) {
    throw new Error('no server matches --only');
  }
  const failures = [];
  for (const entry of servers) {
    console.log(`[step-server-check] ${entry.name}: start`);
    const result = await check(entry, args.python);
    if (result.passed) {
      console.log(`[step-server-check] ${entry.name}: ok`);
    } else {
      console.log(result.output);
      console.log(`--- ${entry.name} server output ---\n${result.serverLog}`);
      console.log(`[step-server-check] ${entry.name}: FAILED`);
      failures.push(entry.name);
    }
  }
  for (const entry of controls) {
    console.log(`[step-server-check] negative control "${entry.name}": start`);
    const result = await check(entry, args.python);
    if (result.startFailed) {
      console.log(`${result.output}\n${result.serverLog}`);
      console.log(
        `[step-server-check] negative control "${entry.name}": FAILED (the broken server did not start)`
      );
      failures.push(entry.name);
    } else if (result.passed) {
      console.log(
        `[step-server-check] negative control "${entry.name}": FAILED (the client test passed against a broken server)`
      );
      failures.push(entry.name);
    } else {
      const failed = result.output
        .split('\n')
        .filter((line) => /^(FAIL|ERROR):/.test(line));
      console.log(
        `[step-server-check] negative control "${entry.name}": ok, the client test failed as it should:\n  ${failed.join('\n  ')}`
      );
    }
  }
  if (failures.length > 0) {
    console.error(`[step-server-check] failed: ${failures.join(', ')}`);
    process.exit(1);
  }
  console.log(
    `[step-server-check] ${servers.length} server(s) passed; ${controls.length} negative control(s) failed as they should`
  );
}

await main();
