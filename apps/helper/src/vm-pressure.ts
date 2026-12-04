import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { VmPressure } from '@quiztaker/core';

const read = (path: string) => readFile(path, 'utf8');
function count(text: string | undefined): number | null {
  if (!text || !/^\d+$/.test(text)) return null;
  const number = Number(text);
  return Number.isSafeInteger(number) ? number : null;
}
function counter(text: string, key: string) {
  return count(text.split('\n').find(line => line.startsWith(key + ' '))?.trim().split(/\s+/)[1]);
}
function limit(text: string) {
  if (text.trim() === 'max') return null;
  const value = count(text.trim());
  if (value === null) throw new Error('Invalid cgroup limit');
  return value;
}

export class VmPressureSampler {
  private previous?: { group: string; at: number; periods: number; throttled: number };
  private sample: VmPressure | null = null;
  private next = 0;

  constructor(private readonly readText = read, private readonly clock = Date.now) {}

  async current(): Promise<VmPressure | null> {
    const now = this.clock();
    if (now < this.next) return this.sample;
    this.next = now + 10_000;
    try {
      const group = (await this.readText('/proc/self/cgroup')).split('\n').find(line => line.startsWith('0::/'))?.slice(3);
      if (!group || group.split('/').includes('..')) throw new Error('No unified cgroup');
      const file = (name: string) => this.readText(join('/sys/fs/cgroup', group, name));
      const [usage, high, max, psi, events, cpu] = await Promise.all([
        file('memory.current'), file('memory.high'), file('memory.max'),
        file('memory.pressure').catch(() => ''), file('memory.events').catch(() => ''), file('cpu.stat').catch(() => ''),
      ]);
      const memoryBytes = count(usage.trim());
      if (memoryBytes === null) throw new Error('No service memory measurement');
      const stall = /^some avg10=(\d+(?:\.\d+)?)\b/m.exec(psi);
      const periods = counter(cpu, 'nr_periods');
      const throttled = counter(cpu, 'nr_throttled');
      const prior = this.previous;
      let percentage: number | null = null;
      let seconds: number | null = null;
      if (periods !== null && throttled !== null && prior?.group === group && periods > prior.periods && throttled >= prior.throttled) {
        percentage = Math.min(100, 100 * (throttled - prior.throttled) / (periods - prior.periods));
        seconds = Math.round((now - prior.at) / 1000);
      }
      this.previous = periods !== null && throttled !== null ? { group, at: now, periods, throttled } : undefined;
      this.sample = { sampledAt: new Date(now).toISOString(), memoryBytes, memoryHighBytes: limit(high), memoryMaxBytes: limit(max),
        memoryStallPercent10s: stall ? Math.min(100, Number(stall[1])) : null, oomKills: counter(events, 'oom_kill'),
        cpuThrottledPeriodsPercent: percentage, cpuSampleSeconds: seconds };
    } catch {
      // Pressure statistics are optional on older kernels and never gate a heartbeat.
      this.sample = null;
      this.previous = undefined;
    }
    return this.sample;
  }
}
