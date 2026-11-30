import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

async function* readReplies(pipe) {
  pipe.setEncoding('utf8');
  let buffer = '';
  for await (const chunk of pipe) {
    buffer += chunk;
    let separator = buffer.indexOf('\0');
    while (separator !== -1) {
      const reply = buffer.slice(0, separator);
      buffer = buffer.slice(separator + 1);
      yield JSON.parse(reply);
      separator = buffer.indexOf('\0');
    }
  }
}

function chromeCommands(commands, replies) {
  const messages = readReplies(replies);
  let nextId = 0;

  // The fixture sends one command at a time. Chrome can emit events between replies.
  return async function send(method, params, sessionId) {
    const id = ++nextId;
    commands.write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    while (true) {
      const { done, value: reply } = await messages.next();
      if (done) {
        throw new Error(`Chrome exited during ${method} before reporting a fixture result`);
      }
      if (reply.id !== id) {
        continue;
      }
      if (reply.error) {
        throw new Error(`${method} failed: ${reply.error.message}`);
      }
      return reply.result;
    }
  };
}

async function readFixtureResult(send, url) {
  let page;
  while (!page) {
    const { targetInfos } = await send('Target.getTargets');
    page = targetInfos.find((target) => target.type === 'page' && target.url === url);
    if (!page) {
      await delay(25);
    }
  }
  const { sessionId } = await send('Target.attachToTarget', {
    targetId: page.targetId,
    flatten: true,
  });
  const { result, exceptionDetails } = await send(
    'Runtime.evaluate',
    {
      expression: `new Promise((resolve) => {
        const observer = new MutationObserver(report);
        observer.observe(document, { subtree: true, attributes: true, attributeFilter: ['data-status'] });
        report();

        function report() {
          const output = document.getElementById('result');
          if (output?.dataset.status) {
            observer.disconnect();
            resolve({ status: output.dataset.status, message: output.textContent });
          }
        }
      })`,
      awaitPromise: true,
      returnByValue: true,
    },
    sessionId,
  );
  if (exceptionDetails) {
    throw new Error(result.description ?? exceptionDetails.text);
  }
  return result.value;
}

export async function runRenderedFixture({ executable, args, url }) {
  // Chrome drives rendering frames while DevTools waits for the fixture result.
  const chrome = spawn(executable, [...args, '--remote-debugging-pipe', url], {
    stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
    timeout: 15_000,
    killSignal: 'SIGKILL',
    windowsHide: true,
  });
  const [, , , commands, replies] = chrome.stdio;
  const exited = new Promise((resolve) => chrome.once('close', resolve));
  const failed = new Promise((_, reject) => {
    chrome.once('error', reject);
    commands.once('error', reject);
  });
  try {
    return await Promise.race([failed, readFixtureResult(chromeCommands(commands, replies), url)]);
  } finally {
    chrome.kill();
    commands.destroy();
    replies.destroy();
    await exited;
  }
}
