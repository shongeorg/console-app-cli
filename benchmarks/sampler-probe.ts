import { DiagnosticsSampler } from "./common";

const sampler = new DiagnosticsSampler(1000);
const take = (sampler as unknown as { take: () => Promise<void> }).take.bind(sampler);

for (let i = 0; i < 3; i += 1) {
  const start = performance.now();
  await take();
  console.log(`take_ms=${(performance.now() - start).toFixed(1)}`);
}
