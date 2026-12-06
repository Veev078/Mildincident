import { AppError } from './errors.ts';

const MiB = 1024 * 1024;
const memoryLimit = 320 * MiB;

type Waiting = { start: () => void; timer: ReturnType<typeof setTimeout> };

export class ImageBudget {
  private active = 0;
  private peakActive = 0;
  private peakWaiting = 0;
  private completed = 0;
  private rejected = 0;
  private previews = 0;
  private readonly waiting: Waiting[] = [];
  private readonly concurrency: number;
  private readonly queueLimit: number;
  private readonly waitMs: number;

  constructor(concurrency: number, queueLimit: number, waitMs: number) {
    this.concurrency = concurrency;
    this.queueLimit = queueLimit;
    this.waitMs = waitMs;
  }

  private busy() {
    this.rejected++;
    return new AppError(503, 'media_busy', 'Image processing is busy. Saved images are still available. Try again in a moment.');
  }

  async run<T>(kind: string, work: () => Promise<T>): Promise<T> {
    if (this.waiting.length >= this.queueLimit) throw this.busy();
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        clearTimeout(entry.timer);
        if (process.memoryUsage.rss() >= memoryLimit) {
          reject(this.busy());
          return;
        }
        this.active++;
        this.peakActive = Math.max(this.active, this.peakActive);
        void Promise.resolve().then(work).then(resolve, reject).finally(() => {
          this.completed++;
          this.active--;
          this.drain();
        });
      };
      const entry: Waiting = {
        start,
        timer: setTimeout(() => {
          const index = this.waiting.indexOf(entry);
          if (index >= 0) {
            if (index < this.previews) this.previews--;
            this.waiting.splice(index, 1);
          }
          reject(this.busy());
        }, this.waitMs),
      };
      // Interactive previews can run before queued research, in arrival order.
      if (kind === 'thumbnail' || kind === 'preview') this.waiting.splice(this.previews++, 0, entry);
      else this.waiting.push(entry);
      this.peakWaiting = Math.max(this.peakWaiting, this.waiting.length);
      this.drain();
    });
  }

  private drain() {
    while (this.active < this.concurrency && this.waiting.length) {
      const next = this.waiting.shift()!;
      if (this.previews) this.previews--;
      next.start();
    }
  }

  metrics() {
    const memory = process.memoryUsage();
    return {
      active: this.active, waiting: this.waiting.length, peakActive: this.peakActive, peakWaiting: this.peakWaiting,
      completed: this.completed, rejected: this.rejected, rssMiB: Math.round(memory.rss / MiB),
      externalMiB: Math.round(memory.external / MiB), peakRssMiB: Math.round(process.resourceUsage().maxRSS / 1024),
    };
  }
}

export const imageWork = new ImageBudget(2, 16, 60_000);
export const imageMetrics = () => imageWork.metrics();

// libvips holds native allocations outside the JS heap. Decode and render one at a time,
// while the other admitted job can wait on its download or small vision request.
export const nativeImageWork = new ImageBudget(1, 4, 30_000);
