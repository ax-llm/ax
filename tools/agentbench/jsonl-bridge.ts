import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export class BridgeInfrastructureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BridgeInfrastructureError';
  }
}

export function bridgeEnvironment(
  overrides: NodeJS.ProcessEnv = {}
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of [
    'PATH',
    'HOME',
    'USER',
    'TMPDIR',
    'TMP',
    'TEMP',
    'LANG',
    'LC_ALL',
    'TZ',
    'VIRTUAL_ENV',
    'PYTHONPATH',
    'PYTHONHOME',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
  ]) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  for (const [name, value] of Object.entries(overrides)) {
    if (/key|token|secret|password|credential|auth/i.test(name))
      throw new BridgeInfrastructureError(
        `Credential-like environment variable is forbidden in the bridge: ${name}`
      );
    env[name] = value;
  }
  return env;
}

/** One private subprocess per episode; stdout is protocol, stderr is diagnostics. */
export class JsonlBridge {
  readonly process: ChildProcessWithoutNullStreams;
  readonly stderr: string[] = [];
  private nextId = 0;
  private closed = false;
  private pending = new Map<
    number,
    {
      resolve: (result: unknown) => void;
      reject: (error: unknown) => void;
      cleanup: () => void;
    }
  >();

  constructor(options: {
    command: string;
    args?: string[];
    cwd?: string;
    env?: NodeJS.ProcessEnv;
  }) {
    this.process = spawn(options.command, options.args ?? [], {
      cwd: options.cwd,
      env: bridgeEnvironment(options.env),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.process.stderr.on('data', (chunk) => {
      this.stderr.push(String(chunk));
    });
    createInterface({ input: this.process.stdout }).on('line', (line) => {
      let response: {
        id: number;
        result?: unknown;
        error?: { message?: string; kind?: string } | string;
      };
      try {
        response = JSON.parse(line);
      } catch {
        this.fail(
          new BridgeInfrastructureError('Bridge emitted invalid JSONL.')
        );
        return;
      }
      const call = this.pending.get(response.id);
      if (!call) return;
      this.pending.delete(response.id);
      call.cleanup();
      if (response.error !== undefined) {
        const error = new Error(
          typeof response.error === 'string'
            ? response.error
            : (response.error.message ?? 'Bridge call failed.')
        );
        error.name =
          typeof response.error === 'object'
            ? (response.error.kind ?? 'BridgeToolError')
            : 'BridgeToolError';
        call.reject(error);
      } else call.resolve(response.result);
    });
    this.process.on('error', (error) =>
      this.fail(new BridgeInfrastructureError(error.message))
    );
    this.process.on('exit', (code, signal) => {
      this.closed = true;
      this.fail(
        new BridgeInfrastructureError(`Bridge exited (${code ?? signal}).`)
      );
    });
  }

  request<T = unknown>(
    method: string,
    params: unknown = {},
    options: { signal?: AbortSignal } = {}
  ): Promise<T> {
    if (this.closed)
      return Promise.reject(new BridgeInfrastructureError('Bridge is closed.'));
    if (options.signal?.aborted) return Promise.reject(options.signal.reason);
    const id = ++this.nextId;
    return new Promise<T>((resolve, reject) => {
      const abort = () => {
        this.pending.delete(id);
        reject(options.signal?.reason);
      };
      const cleanup = () => options.signal?.removeEventListener('abort', abort);
      options.signal?.addEventListener('abort', abort, { once: true });
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        cleanup,
      });
      this.process.stdin.write(
        `${JSON.stringify({ id, method, params })}\n`,
        (error) => {
          if (!error) return;
          this.pending.delete(id);
          cleanup();
          reject(new BridgeInfrastructureError(error.message));
        }
      );
    });
  }

  private fail(error: unknown) {
    for (const call of this.pending.values()) {
      call.cleanup();
      call.reject(error);
    }
    this.pending.clear();
  }

  async close(graceMs = 1000): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.fail(new BridgeInfrastructureError('Bridge closed.'));
    this.process.stdin.end();
    const exited = new Promise<void>((resolve) =>
      this.process.once('exit', () => resolve())
    );
    this.process.kill('SIGTERM');
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      exited,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, graceMs);
      }),
    ]);
    if (timer) clearTimeout(timer);
    if (this.process.exitCode === null && this.process.signalCode === null)
      this.process.kill('SIGKILL');
  }
}
