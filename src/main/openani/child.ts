// Отдельный вход Electron. Никаких хранилищ, сети или обработчиков Uvi.
import type { SpeechEvent } from '../speech/feed';
import { loadBody } from './model';
import { BodyRunner, type WindowResult } from './runner';

export type Request = SpeechEvent | { type: 'visibility'; visible: boolean };
export type Response =
  | { type: 'ready' | 'ack' | 'alive' }
  | { type: 'failed'; reason: 'load' | 'compute' }
  | WindowResult;

const port = process.parentPort;
const post = (message: Response): void => port.postMessage(message);

async function start(): Promise<void> {
  const model = await loadBody(process.argv[2]);
  // Прогрев не входит в историю. Оба графа выполняются до сигнала ready.
  await model.window(0, [], [], {});
  const runner = new BodyRunner(model, post, (reason) => post({ type: 'failed', reason }));
  port.on('message', ({ data }: { data: Request }) => {
    try {
      if (data.type === 'visibility') runner.show(data.visible);
      else runner.receive(data);
      if (data.type === 'samples') post({ type: 'ack' });
    } catch {
      post({ type: 'failed', reason: 'compute' });
    }
  });
  setInterval(() => post({ type: 'alive' }), 1000).unref();
  post({ type: 'ready' });
}

void start().catch(() => post({ type: 'failed', reason: 'load' }));
