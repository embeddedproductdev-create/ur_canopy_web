export type UnorderedInsert<T> = (
  documents: T[],
  options: { ordered: false },
) => Promise<unknown>;

interface BatchRequest<T> {
  documents: T[];
  resolve(): void;
  reject(error: unknown): void;
}

export class UnorderedBatchWriter<T> {
  private readonly pending: BatchRequest<T>[] = [];
  private pendingCount = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private flushing: Promise<void> | undefined;

  constructor(
    private readonly insert: UnorderedInsert<T>,
    private readonly maxBatchSize = 100,
    private readonly flushDelayMs = 10,
  ) {}

  enqueue(documents: T[]): Promise<void> {
    if (documents.length === 0) return Promise.resolve();

    const requestPromise = new Promise<void>((resolve, reject) => {
      this.pending.push({ documents, resolve, reject });
    });
    this.pendingCount += documents.length;
    if (this.pendingCount >= this.maxBatchSize) {
      void this.flush();
    } else if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = undefined;
        void this.flush();
      }, this.flushDelayMs);
    }
    return requestPromise;
  }

  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.flushing) {
      await this.flushing;
      if (this.pending.length > 0) await this.flush();
      return;
    }
    if (this.pending.length === 0) return;

    const requests = this.pending.splice(0);
    this.pendingCount = 0;
    const documents = requests.flatMap((request) => request.documents);
    this.flushing = Promise.resolve()
      .then(() => this.insert(documents, { ordered: false }))
      .then(
        () => {
          requests.forEach((request) => request.resolve());
        },
        (error: unknown) => {
          requests.forEach((request) => request.reject(error));
        },
      );
    await this.flushing;
    this.flushing = undefined;
    if (this.pending.length > 0) await this.flush();
  }
}
