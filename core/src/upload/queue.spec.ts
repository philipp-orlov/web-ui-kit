import { UploadQueue, type SendHooks, type Transfer, type UploadResponse } from './queue';
import { checkSelection, extensionsAccept, formatBytes } from './selection';
import { describeResponse } from './outcome';

/** A sender whose transfers the test finishes by hand. */
interface ManualTransfer {
  file: File;
  hooks: SendHooks;
  resolve(response: UploadResponse): void;
  reject(error: Error): void;
  aborted: boolean;
}

function manualSender() {
  const started: ManualTransfer[] = [];
  const send = (file: File, hooks: SendHooks): Transfer => {
    let resolve!: (response: UploadResponse) => void;
    let reject!: (error: Error) => void;
    const done = new Promise<UploadResponse>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const entry: ManualTransfer = { file, hooks, resolve, reject, aborted: false };
    started.push(entry);
    return { done, abort: () => (entry.aborted = true) };
  };
  return { send, started };
}

const file = (name: string, size = 10) => new File([new Uint8Array(size)], name);
const flush = () => new Promise(r => setTimeout(r, 0));

describe('UploadQueue', () => {
  it('sends at most `concurrency` files at once, and starts the next one as a slot frees', async () => {
    const { send, started } = manualSender();
    const queue = new UploadQueue({ send, describe: describeResponse, concurrency: 2 });
    queue.add([file('a.jpg'), file('b.jpg'), file('c.jpg')]);
    expect(started.map(s => s.file.name)).toEqual(['a.jpg', 'b.jpg']);
    expect(queue.items.map(i => i.state)).toEqual(['uploading', 'uploading', 'waiting']);

    started[0].resolve({ status: 200, body: { message: 'Added.' } });
    await flush();
    expect(started.map(s => s.file.name)).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);
    expect(queue.items[0].state).toBe('done');
    expect(queue.items[0].outcome).toEqual({ level: 'success', message: 'Added.' });
    expect(queue.busy).toBe(true);
  });

  it('reports progress while sending, then processing once every byte is sent', () => {
    const { send, started } = manualSender();
    const queue = new UploadQueue({ send, describe: describeResponse });
    queue.add([file('a.jpg')]);
    started[0].hooks.onProgress(0.5);
    expect(queue.items[0].progress).toBe(0.5);
    expect(queue.items[0].state).toBe('uploading');
    started[0].hooks.onSent();
    expect(queue.items[0].state).toBe('processing');
    expect(queue.items[0].progress).toBe(1);
  });

  it('keeps the outcome of a failed connection as an error and goes on with the rest', async () => {
    const { send, started } = manualSender();
    const queue = new UploadQueue({ send, describe: describeResponse, concurrency: 1 });
    queue.add([file('a.jpg'), file('b.jpg')]);
    started[0].reject(new Error('lost'));
    await flush();
    expect(queue.items[0].outcome?.level).toBe('error');
    expect(queue.items[1].state).toBe('uploading');
  });

  it('tells subscribers of every change, and stops telling after unsubscribing', () => {
    const { send, started } = manualSender();
    const queue = new UploadQueue({ send, describe: describeResponse });
    const seen: string[] = [];
    const stop = queue.subscribe(items => seen.push(items.map(i => i.state).join(',')));
    queue.add([file('a.jpg')]);
    started[0].hooks.onSent();
    stop();
    queue.add([file('b.jpg')]);
    expect(seen).toEqual(['', 'waiting', 'uploading', 'processing']);
  });

  it('clears only the finished files and aborts everything on dispose', async () => {
    const { send, started } = manualSender();
    const queue = new UploadQueue({ send, describe: describeResponse, concurrency: 2 });
    queue.add([file('a.jpg'), file('b.jpg')]);
    started[0].resolve({ status: 200, body: null });
    await flush();
    queue.clearFinished();
    expect(queue.items.map(i => i.file.name)).toEqual(['b.jpg']);
    queue.dispose();
    expect(started[1].aborted).toBe(true);
    expect(queue.items).toEqual([]);
  });

  it('keeps the concurrency when a listener adds files as the first one starts', () => {
    const { send, started } = manualSender();
    const queue = new UploadQueue({ send, describe: describeResponse, concurrency: 1 });
    let added = false;
    queue.subscribe(items => {
      if (!added && items[0]?.state === 'uploading') {
        added = true;
        queue.add([file('b.jpg')]);
      }
    });
    queue.add([file('a.jpg')]);
    expect(started.map(s => s.file.name)).toEqual(['a.jpg']);
    expect(queue.items.map(i => i.state)).toEqual(['uploading', 'waiting']);
  });

  it('never sends more than `concurrency` files at once, with listeners that add files on every change', async () => {
    let open = 0;
    let peak = 0;
    const pending: Array<() => void> = [];
    const send = (): Transfer => {
      peak = Math.max(peak, ++open);
      const done = new Promise<UploadResponse>(resolve => pending.push(() => {
        open--;
        resolve({ status: 200, body: null });
      }));
      return { done, abort: () => undefined };
    };
    const queue = new UploadQueue({ send, describe: describeResponse, concurrency: 1 });
    let extra = 3;
    queue.subscribe(items => {
      if (extra > 0 && items.some(i => i.state === 'uploading')) {
        extra--;
        queue.add([file(`extra${extra}.jpg`)]);
      }
    });
    queue.add([file('a.jpg')]);
    while (pending.length > 0) {
      pending.shift()!();
      await flush();
    }
    expect(peak).toBe(1);
    expect(queue.items.every(i => i.state === 'done')).toBe(true);
    expect(queue.items.length).toBe(4);
  });

  it('starts no transfer when a listener disposes the queue as the first file starts', () => {
    const { send, started } = manualSender();
    const queue = new UploadQueue({ send, describe: describeResponse, concurrency: 1 });
    queue.subscribe(items => {
      if (items[0]?.state === 'uploading') queue.dispose();
    });
    queue.add([file('a.jpg'), file('b.jpg')]);
    expect(started).toEqual([]);
    expect(queue.items).toEqual([]);
  });

  it('fails a file whose sender throws, frees its slot and goes on with the rest', async () => {
    const { send: manual, started } = manualSender();
    const send = (f: File, hooks: SendHooks): Transfer => {
      if (f.name === 'a.jpg') throw new Error('no connection');
      return manual(f, hooks);
    };
    const queue = new UploadQueue({ send, describe: describeResponse, concurrency: 1 });
    expect(() => queue.add([file('a.jpg'), file('b.jpg')])).not.toThrow();
    expect(queue.items[0].state).toBe('done');
    expect(queue.items[0].outcome?.level).toBe('error');
    expect(started.map(s => s.file.name)).toEqual(['b.jpg']);
    expect(queue.items[1].state).toBe('uploading');
    started[0].resolve({ status: 200, body: null });
    await flush();
    expect(queue.busy).toBe(false);
  });

  it('goes through many files whose sender throws without growing the stack', () => {
    const send = (): Transfer => {
      throw new Error('refused');
    };
    const queue = new UploadQueue({ send, describe: describeResponse, concurrency: 1 });
    const files = Array.from({ length: 5000 }, (_, i) => file(`f${i}.jpg`, 1));
    queue.add(files);
    expect(queue.busy).toBe(false);
    expect(queue.items.every(i => i.outcome?.level === 'error')).toBe(true);
  });

  it('replaces an item on change rather than editing it, so subscribers can compare references', () => {
    const { send, started } = manualSender();
    const queue = new UploadQueue({ send, describe: describeResponse });
    queue.add([file('a.jpg')]);
    const before = queue.items[0];
    started[0].hooks.onProgress(0.3);
    expect(queue.items[0]).not.toBe(before);
    expect(before.progress).toBe(0);
  });
});

describe('checkSelection', () => {
  const rules = { maxFiles: 3, maxBytes: 1024, accepts: extensionsAccept(['.jpg', '.jpeg', '.pdf']) };

  it('refuses a selection larger than the limit as a whole', () => {
    const result = checkSelection([file('a.jpg'), file('b.jpg'), file('c.jpg'), file('d.jpg')], rules);
    expect(result.tooMany).toBe(4);
    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual([]);
  });

  it('sorts the rest into accepted and rejected, with a reason for each rejected file', () => {
    const big = file('huge.pdf', 2048);
    const result = checkSelection([file('a.JPG'), file('notes.txt'), file('empty.pdf', 0), big], { ...rules, maxFiles: 10 });
    expect(result.accepted.map(f => f.name)).toEqual(['a.JPG']);
    expect(result.rejected.map(r => r.file.name)).toEqual(['notes.txt', 'empty.pdf', 'huge.pdf']);
    expect(result.rejected[2].reason).toContain('larger than 1 KB');
  });

  it('matches extensions without case and without accepting a name that merely ends with one', () => {
    const accepts = extensionsAccept(['.pdf']);
    expect(accepts('Scan.PDF')).toBe(true);
    expect(accepts('pdf')).toBe(false);
    expect(accepts('report.pdf.exe')).toBe(false);
  });

  it('formats sizes for people', () => {
    expect(formatBytes(900)).toBe('900 B');
    expect(formatBytes(512 * 1024)).toBe('512 KB');
    expect(formatBytes(3.4 * 1024 * 1024)).toBe('3.4 MB');
    expect(formatBytes(200 * 1024 * 1024)).toBe('200 MB');
  });
});

describe('describeResponse', () => {
  it('reads a 2xx answer as success with the server message, and other answers as errors', () => {
    expect(describeResponse({ status: 200, body: { message: 'Added 3 pictures.' } })).toEqual({ level: 'success', message: 'Added 3 pictures.' });
    expect(describeResponse({ status: 401, body: { error: 'the token is not valid' } })).toEqual({ level: 'error', message: 'the token is not valid' });
    expect(describeResponse({ status: 500, body: '<html>' })).toEqual({ level: 'error', message: 'The server refused the file (HTTP 500).' });
  });
});
