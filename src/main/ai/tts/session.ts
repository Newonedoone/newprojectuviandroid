// ============================================
// TTS — потоковый синтез в пределах одного хода
// ============================================
// Оркестратор передаёт фразы через push и завершает сессию вызовом end.
// Синтез следующей фразы может начаться заранее в пределах lookahead,
// но onAudio выдаёт её фрагменты только после завершения предыдущей.
// Порядковый номер аудиофрагмента присваивает оркестратор в emitAudio.

import type { TTSResult } from './index';

export interface TtsSession {
  // Поставить текст-чанк (предложение) на синтез. Фрагменты эмитятся через onAudio
  // в порядке вызовов push. Резолвится, когда синтез ЭТОГО чанка завершён (для
  // lookahead/диагностики); оркестратор результат не ждёт — полагается на end().
  push(text: string): Promise<void>;
  // Дождаться синтеза и упорядоченного эмита всех поставленных чанков.
  end(): Promise<void>;
}

export interface TtsSessionOpts {
  /** Отмена хода (Stop/barge-in): обрывает синтез и эмит. */
  signal?: AbortSignal;
  /** Эмит одного аудио-фрагмента (= orchestrator.emitAudio). */
  onAudio: (chunk: TTSResult) => void;
  /**
   * При ошибке синтеза пропускаем фрагмент и продолжаем ответ. Этот обработчик
   * вызывается для каждого сбоя, кроме отмены. Оркестратор показывает одну модалку за ход.
   */
  onError?: (error: unknown) => void;
  /** На сколько чанков вперёд может убегать синтез относительно эмита. */
  lookahead: number;
  /** Минимальный размер pcm-фрагмента (байты) перед эмитом (см. stream-util). */
  minChunkBytes: number;
}

// Продюсер одного чанка: синтезирует `text` и отдаёт фрагменты через onFragment по
// мере готовности. Реализация выбирается по kind активного провайдера (см. index).
export type ChunkProducer = (
  text: string,
  signal: AbortSignal | undefined,
  onFragment: (frag: TTSResult) => void,
) => Promise<void>;

// Мини-очередь фрагментов одного чанка: продюсер пишет (write), эмит-петля читает
// через async-итератор (yield по мере прихода, до close). Так фрагменты чанка можно
// буферизовать, пока эмит-петля доигрывает предыдущий чанк, не нарушая порядок.
class FragmentPipe {
  private queue: TTSResult[] = [];
  private closed = false;
  private error: unknown = null;
  private wake: (() => void) | null = null;

  write(frag: TTSResult): void {
    if (this.closed) return;
    this.queue.push(frag);
    this.signal();
  }

  close(): void {
    this.closed = true;
    this.signal();
  }

  fail(error: unknown): void {
    this.error = error;
    this.closed = true;
    this.signal();
  }

  private signal(): void {
    const wake = this.wake;
    this.wake = null;
    wake?.();
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<TTSResult> {
    for (;;) {
      while (this.queue.length > 0) {
        yield this.queue.shift() as TTSResult;
      }
      if (this.closed) {
        if (this.error) throw this.error;
        return;
      }
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }
  }
}

// Собрать сессию вокруг конкретного продюсера. jobs — промисы завершения синтеза
// чанков (для lookahead-гейта); emitChain — последовательный (по порядку push)
// дренаж пайпов в onAudio.
export function makeTtsSession(produce: ChunkProducer, opts: TtsSessionOpts): TtsSession {
  const jobs: Array<Promise<void>> = [];
  let emitChain: Promise<void> = Promise.resolve();
  const aborted = (): boolean => opts.signal?.aborted ?? false;

  function push(text: string): Promise<void> {
    const index = jobs.length;
    const pipe = new FragmentPipe();

    // Продюсер с lookahead-гейтом: не стартуем синтез, пока чанк (index - lookahead)
    // не досинтезирован — это ограничивает число запросов «в полёте».
    const job = (async (): Promise<void> => {
      const back = index - opts.lookahead;
      if (back >= 0) await jobs[back].catch(() => undefined);
      if (aborted()) {
        pipe.close();
        return;
      }
      try {
        await produce(text, opts.signal, (frag) => pipe.write(frag));
        pipe.close();
      } catch (e) {
        pipe.fail(e);
      }
    })();
    jobs.push(job);

    // Эмит строго по порядку: дренируем пайп этого чанка после предыдущих. Падение
    // синтеза отдельного чанка логируем, сообщаем наверх (onError → модалка) и
    // пропускаем, не валя весь ответ.
    emitChain = emitChain.then(async () => {
      try {
        for await (const frag of pipe) opts.onAudio(frag);
      } catch (e) {
        if (!aborted()) {
          console.error('[Agent] TTS chunk error:', e);
          opts.onError?.(e);
        }
      }
    });

    return job;
  }

  async function end(): Promise<void> {
    await Promise.allSettled(jobs);
    await emitChain;
  }

  return { push, end };
}
