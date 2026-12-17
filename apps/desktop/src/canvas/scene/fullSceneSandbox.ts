import { spawn } from 'node:child_process';
import { lstat, readdir, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export type FullSceneProcess = { executable: string; script: string; readDirectories: string[]; writeDirectory: string; home: string; tmp: string; signal: AbortSignal; timeoutMs: number; maxBytes: number };
const quote = (s: string) => JSON.stringify(s);
/** No inherited home, network, shell or child execution. Only the measured Metal compiler IPC service. */
export function fullSceneSandboxProfile(input: Omit<FullSceneProcess, 'signal' | 'timeoutMs' | 'maxBytes'>) {
  const app = input.executable.slice(0, input.executable.indexOf('/Contents/') + '/Contents'.length);
  if (!input.executable.includes('/Contents/')) throw Error('FULL_SCENE_SANDBOX_UNAVAILABLE');
  const reads = [app, '/System/Library', '/usr/lib', '/private/var/db/dyld', ...input.readDirectories];
  return `(version 1)\n(deny default)\n(allow process-exec (literal ${quote(input.executable)}))\n` +
    `(allow file-read* ${reads.map(p => `(subpath ${quote(p)})`).join(' ')} (literal "/") (literal "/dev/null") (literal "/dev/urandom") (literal "/dev/random"))\n` +
    `(allow file-read-metadata (literal "/Applications") (literal "/Applications/Blender.app") (literal "/Users") (literal "/private") (literal "/private/tmp"))\n` +
    `(allow file-read* file-write* (subpath ${quote(input.writeDirectory)}) (subpath ${quote(input.home)}) (subpath ${quote(input.tmp)}))\n` +
    `(allow sysctl-read (sysctl-name-regex #"^hw[.]") (sysctl-name-regex #"^machdep[.]cpu[.]") (sysctl-name "kern.osrelease") (sysctl-name "kern.osversion") (sysctl-name "kern.ostype") (sysctl-name "kern.version") (sysctl-name "kern.hostname") (sysctl-name "kern.osproductversion"))\n(allow mach-lookup (global-name "com.apple.MTLCompilerService"))\n(allow iokit-open (iokit-user-client-class "IOSurfaceRootUserClient") (iokit-user-client-class "AGXDeviceUserClient"))\n`;
}
export async function fullSceneBudget(directory: string, maxBytes: number) {
  let bytes = 0, count = 0;
  async function walk(path: string) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      if (++count > 512) throw Error('FULL_SCENE_BUDGET');
      const file = join(path, entry.name), stat = await lstat(file);
      if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile()) || (stat.isFile() && stat.nlink > 1)) throw Error('FULL_SCENE_UNSAFE_PATH');
      bytes += stat.size;
      if (bytes > maxBytes || stat.size > 256 * 1024 * 1024) throw Error('FULL_SCENE_BUDGET');
      if (stat.isDirectory()) await walk(file);
    }
  }
  await walk(directory);
}
export async function runFullSceneSandbox(input: FullSceneProcess): Promise<void> {
  if (process.platform !== 'darwin' || input.signal.aborted) throw Error('FULL_SCENE_SANDBOX_UNAVAILABLE');
  if (await realpath(input.executable) !== input.executable || !(await lstat(input.executable)).isFile()) throw Error('FULL_SCENE_SANDBOX_UNAVAILABLE');
  const profile = fullSceneSandboxProfile(input);
  await new Promise<void>((resolve, reject) => {
    const child = spawn('/usr/bin/sandbox-exec', ['-p', profile, input.executable, '--background', '--factory-startup', '--disable-autoexec', '--python-exit-code', '73', '--python', input.script], {
      cwd: input.writeDirectory, detached: true,
      env: { PATH: '/usr/bin:/bin', HOME: input.home, TMPDIR: input.tmp + '/', LANG: 'en_US.UTF-8', BLENDER_USER_CONFIG: input.home, BLENDER_USER_SCRIPTS: input.home, BLENDER_USER_DATAFILES: input.home },
      stdio: ['ignore', 'ignore', 'ignore'],
    });
    let failure = '', killing = false, checking = false, closed = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    function kill(code: string) {
      if (killing || closed) return;
      killing = true; failure = code;
      const send = (signal: NodeJS.Signals) => { try { if (child.pid) process.kill(-child.pid, signal); } catch { /* exited */ } };
      send('SIGTERM'); killTimer = setTimeout(() => send('SIGKILL'), 1500);
    }
    const abort = () => kill('FULL_SCENE_CANCELLED');
    input.signal.addEventListener('abort', abort, { once: true });
    if (input.signal.aborted) abort();
    const timer = setTimeout(() => kill('FULL_SCENE_TIMEOUT'), input.timeoutMs);
    const monitor = setInterval(() => {
      if (checking) return;
      checking = true;
      void fullSceneBudget(dirname(input.writeDirectory), input.maxBytes).catch(() => kill('FULL_SCENE_BUDGET')).finally(() => { checking = false; });
      // Host-only ps; never available to the model process. RSS cap is enforced with a bounded watchdog.
      if (child.pid) {
        const ps = spawn('/bin/ps', ['-o', 'rss=', '-p', String(child.pid)], { stdio: ['ignore', 'pipe', 'ignore'] });
        let rss = ''; ps.stdout.on('data', chunk => { rss += String(chunk).slice(0, 80); });
        ps.on('close', () => { if (Number(rss.trim()) > 4 * 1024 * 1024) kill('FULL_SCENE_BUDGET'); });
        ps.on('error', () => kill('FULL_SCENE_BUDGET'));
      }
    }, 250);
    function finish(error?: Error) {
      if (closed) return;
      closed = true;
      clearTimeout(timer); clearInterval(monitor); if (killTimer) clearTimeout(killTimer);
      input.signal.removeEventListener('abort', abort);
      if (error) reject(error); else resolve();
    }
    child.once('error', () => finish(Error('FULL_SCENE_SANDBOX_UNAVAILABLE')));
    child.once('close', code => finish(failure || code !== 0 ? Error(failure || 'FULL_SCENE_PROCESS_FAILED') : undefined));
  });
  await fullSceneBudget(dirname(input.writeDirectory), input.maxBytes);
}
