import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const runBrowser = promisify(execFile);

function launchError(error) {
  if (error.code === 'ENOENT') {
    return new Error('Set CHROME_BIN to the path of Chrome or another Chromium browser.', {
      cause: error,
    });
  }
  return error;
}

export async function dumpChromePage({ executable, args, url }) {
  try {
    const { stdout } = await runBrowser(
      executable,
      [...args, '--virtual-time-budget=2000', '--dump-dom', url],
      { timeout: 15_000, windowsHide: true },
    );
    return stdout;
  } catch (error) {
    throw launchError(error);
  }
}

async function* devToolsMessages(stream) {
  stream.setEncoding('utf8');
  let remainder = '';
  for await (const chunk of stream) {
    const messages = (remainder + chunk).split('\0');
    remainder = messages.pop();
    for (const message of messages) {
      yield JSON.parse(message);
    }
  }
}

export async function withChromeInput({ executable, args, url }, exercise) {
  // Chrome uses descriptors 3 and 4 for DevTools messages on the debug pipe.
  const browser = spawn(executable, [...args, '--remote-debugging-pipe', 'about:blank'], {
    stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
    timeout: 15_000,
    killSignal: 'SIGKILL',
    windowsHide: true,
  });
  const [, , stderr, input, output] = browser.stdio;
  const write = promisify(input.write.bind(input));
  const replies = devToolsMessages(output);
  const closed = new Promise((resolve) => browser.once('close', resolve));
  let processError;
  let diagnostics = '';
  let lastId = 0;

  browser.on('error', (error) => {
    processError = launchError(error);
  });
  // The write callback already returns pipe errors to the caller.
  input.on('error', () => {});
  stderr.setEncoding('utf8').on('data', (chunk) => {
    diagnostics = (diagnostics + chunk).slice(-4_096);
  });

  // Commands are awaited in order, so protocol notifications can be skipped while awaiting a reply.
  async function command(method, params = {}, sessionId) {
    const id = ++lastId;
    await write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    for (;;) {
      const { value: reply, done } = await replies.next();
      if (done) {
        throw new Error(`Chrome closed while running ${method}. ${diagnostics.trim()}`);
      }
      if (reply.id !== id) {
        continue;
      }
      if (reply.error) {
        throw new Error(`${method}: ${reply.error.message}`);
      }
      return reply.result;
    }
  }

  try {
    const { targetInfos } = await command('Target.getTargets');
    const tab = targetInfos.find((target) => target.type === 'page');
    if (!tab) {
      throw new Error('Chrome did not start with a tab.');
    }
    const { sessionId } = await command('Target.attachToTarget', {
      targetId: tab.targetId,
      flatten: true,
    });
    const send = (method, params) => command(method, params, sessionId);
    const { errorText } = await send('Page.navigate', { url });
    if (errorText) {
      throw new Error(`Chrome could not load the fixture: ${errorText}`);
    }

    async function evaluate(expression) {
      const { result, exceptionDetails } = await send('Runtime.evaluate', {
        expression,
        returnByValue: true,
      });
      if (exceptionDetails) {
        throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      }
      return result.value;
    }

    await exercise({ send, evaluate });
  } catch (error) {
    throw processError ?? error;
  } finally {
    if (browser.pid && browser.exitCode === null && browser.signalCode === null) {
      try {
        await command('Browser.close');
      } catch {
        browser.kill();
      }
    }
    await replies.return();
    await closed;
  }
}
