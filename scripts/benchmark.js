// Measures end-to-end latency of the hybrid pipeline (regex + bert-base-NER).
// Usage: npm run benchmark
import { scrubText, warmUp } from '../scrubber.js';

const samples = [
    'Hi, I am Arjun Mehta from Infosys in Pune. Email arjun.mehta@gmail.com or call 9876543210.',
    'My PAN is ABCDE1234F and Aadhaar 4521 7896 1234. Card 4111 1111 1111 1111, server 192.168.1.42.',
    'Priya Sharma moved from Mumbai to Bangalore to join Google. Reach her at priya@corp.in.',
    'Please summarise the meeting between Rahul Verma, Sneha Iyer and the Microsoft team in Hyderabad.',
];
const RUNS = Number(process.env.RUNS || 50);
const TARGET_MS = 200;

await warmUp();
const times = [];
for (let i = 0; i < RUNS; i++) {
    const r = await scrubText(samples[i % samples.length]);
    times.push(r.metrics.totalMs);
}
times.sort((a, b) => a - b);
const pct = (p) => times[Math.min(times.length - 1, Math.floor(times.length * p))];
console.log(`runs=${RUNS}  p50=${pct(0.5)}ms  p95=${pct(0.95)}ms  max=${times.at(-1)}ms`);
console.log(pct(0.95) < TARGET_MS ? `PASS: p95 under ${TARGET_MS}ms` : `FAIL: p95 over ${TARGET_MS}ms`);
process.exit(pct(0.95) < TARGET_MS ? 0 : 1);
