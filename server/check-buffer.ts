import { configuration } from './config.ts';
import { BufferDrafts } from './providers/buffer.ts';

const config = configuration();
if (config.fixture || !config.targets.size || !config.bufferToken) {
  console.error('Configure MI_BRANDS_JSON and BUFFER_ACCESS_TOKEN in an editorial environment.');
  process.exitCode = 1;
} else {
  const provider = new BufferDrafts(config.bufferToken);
  for (const [brand, target] of config.targets) {
    try {
      await provider.check(target);
      console.log(brand + ' — Buffer channel read verified.');
    } catch {
      console.error(brand + ' — Buffer channel read failed.');
      process.exitCode = 1;
    }
  }
}
