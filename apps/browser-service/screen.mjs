// The screen in memory the browser draws on (Xvfb, display :99). The
// stealth-browser image starts it before the service's program; the image with
// Patchright's Chromium doesn't, so the program starts it itself.
//
// A screen that ended without cleaning up (the computer restarted, the
// container was stopped hard) leaves its lock file and socket behind, and a new
// screen refuses to start while they are there. So a lock whose program isn't
// running is taken away before a screen is started.

import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

/** Whether a program with this process number is running. */
export function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // Running, as someone else.
    return error?.code === 'EPERM';
  }
}

/** The process number of the program holding display :n, or null when nothing is. */
export function screenHolder(n = 99, tmp = '/tmp') {
  let pid;
  try {
    pid = Number(readFileSync(join(tmp, `.X${n}-lock`), 'utf8').trim());
  } catch {
    return null;
  }
  return Number.isInteger(pid) && pid > 0 && isRunning(pid) ? pid : null;
}

/** Takes away the lock file and socket of a screen that isn't running. Says whether a screen is running. */
export function clearStaleScreen(n = 99, tmp = '/tmp') {
  if (screenHolder(n, tmp) !== null) return true;
  rmSync(join(tmp, `.X${n}-lock`), { force: true });
  rmSync(join(tmp, '.X11-unix', `X${n}`), { force: true });
  return false;
}
