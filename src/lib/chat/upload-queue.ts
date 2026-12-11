export const DEFAULT_UPLOAD_CONCURRENCY = 3;

type QueuedTask<T> = {
  id: string;
  priority: number;
  order: number;
  signal?: AbortSignal;
  abortHandler?: () => void;
  run: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
};

function createAbortError() {
  return typeof DOMException !== "undefined"
    ? new DOMException("Tải tệp đã bị hủy.", "AbortError")
    : new Error("Tải tệp đã bị hủy.");
}

/**
 * Coordinates concurrent attachment uploads with smaller-file priority and strict per-task
 * error isolation so one failed upload never blocks or cancels remaining queued tasks.
 */
export class UploadQueueManager {
  private readonly concurrency: number;
  private activeCount = 0;
  private sequence = 0;
  private readonly pendingQueue: Array<QueuedTask<unknown>> = [];
  private readonly activeTasks = new Map<string, AbortController>();

  constructor(concurrency = DEFAULT_UPLOAD_CONCURRENCY) {
    this.concurrency = Math.max(1, Math.floor(concurrency));
  }

  enqueue<T>(
    id: string,
    priority: number,
    task: (signal: AbortSignal) => Promise<T>,
    externalSignal?: AbortSignal,
  ): Promise<T> {
    if (externalSignal?.aborted) {
      return Promise.reject(createAbortError());
    }

    return new Promise<T>((resolve, reject) => {
      const taskController = new AbortController();
      const relayExternalAbort = () => taskController.abort();
      externalSignal?.addEventListener("abort", relayExternalAbort, { once: true });

      const cleanupRelay = () => {
        externalSignal?.removeEventListener("abort", relayExternalAbort);
      };

      const queuedItem: QueuedTask<T> = {
        id,
        priority: Number.isFinite(priority) ? priority : Number.MAX_SAFE_INTEGER,
        order: ++this.sequence,
        signal: taskController.signal,
        run: async () => {
          this.activeTasks.set(id, taskController);
          try {
            return await task(taskController.signal);
          } finally {
            if (this.activeTasks.get(id) === taskController) {
              this.activeTasks.delete(id);
            }
            cleanupRelay();
          }
        },
        resolve,
        reject: (reason?: unknown) => {
          cleanupRelay();
          reject(reason);
        },
      };

      const abortHandler = () => {
        const index = this.pendingQueue.indexOf(queuedItem as QueuedTask<unknown>);
        if (index >= 0) {
          this.pendingQueue.splice(index, 1);
          queuedItem.reject(createAbortError());
        }
      };
      queuedItem.abortHandler = abortHandler;
      taskController.signal.addEventListener("abort", abortHandler, { once: true });

      this.pendingQueue.push(queuedItem as QueuedTask<unknown>);
      this.pump();
    });
  }

  cancel(id: string) {
    const activeController = this.activeTasks.get(id);
    if (activeController) {
      activeController.abort();
    }
    for (let index = this.pendingQueue.length - 1; index >= 0; index -= 1) {
      if (this.pendingQueue[index].id === id) {
        const [removed] = this.pendingQueue.splice(index, 1);
        if (removed.abortHandler) {
          removed.signal?.removeEventListener("abort", removed.abortHandler);
        }
        removed.reject(createAbortError());
      }
    }
  }

  cancelAll() {
    for (const controller of this.activeTasks.values()) {
      controller.abort();
    }
    this.activeTasks.clear();
    while (this.pendingQueue.length > 0) {
      const item = this.pendingQueue.shift();
      if (!item) continue;
      if (item.abortHandler) {
        item.signal?.removeEventListener("abort", item.abortHandler);
      }
      item.reject(createAbortError());
    }
  }

  private pump() {
    while (this.activeCount < this.concurrency && this.pendingQueue.length > 0) {
      let bestIndex = 0;
      for (let index = 1; index < this.pendingQueue.length; index += 1) {
        const candidate = this.pendingQueue[index];
        const best = this.pendingQueue[bestIndex];
        if (
          candidate.priority < best.priority ||
          (candidate.priority === best.priority && candidate.order < best.order)
        ) {
          bestIndex = index;
        }
      }

      const [nextTask] = this.pendingQueue.splice(bestIndex, 1);
      if (!nextTask) return;
      if (nextTask.abortHandler) {
        nextTask.signal?.removeEventListener("abort", nextTask.abortHandler);
      }
      if (nextTask.signal?.aborted) {
        nextTask.reject(createAbortError());
        continue;
      }

      this.activeCount += 1;
      void nextTask
        .run()
        .then((value) => {
          nextTask.resolve(value);
        })
        .catch((error) => {
          nextTask.reject(error);
        })
        .finally(() => {
          this.activeCount = Math.max(0, this.activeCount - 1);
          this.pump();
        });
    }
  }
}
