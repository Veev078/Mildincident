import { readFileSync } from 'node:fs';
import { AppError } from './errors.ts';

const MiB = 1024 * 1024;
const rssCeiling = 320 * MiB;
const imageHeadroom = 180 * MiB;
export const IMAGE_PIXELS_MAX = 16_000_000;

export function cgroupMemory(name: 'max' | 'current' | 'peak') {
  try {
    const value = readFileSync('/sys/fs/cgroup/memory.' + name, 'utf8').trim();
    return /^\d+$/.test(value) ? Number(value) : null;
  } catch {
    return null;
  }
}

const cgroupLimit = cgroupMemory('max');
export function hasImageHeadroom(rss: number, limit: number | null, used: number | null) {
  // On small containers the kernel accounts for the whole service. Reserve enough
  // for a full decode and orientation plus the compressed inputs and other work.
  if (limit !== null && limit <= 1024 * MiB && used !== null) return used + imageHeadroom < limit;
  return rss < rssCeiling;
}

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
        const used = cgroupLimit !== null && cgroupLimit <= 1024 * MiB ? cgroupMemory('current') : null;
        if (!hasImageHeadroom(process.memoryUsage.rss(), cgroupLimit, used)) {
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
