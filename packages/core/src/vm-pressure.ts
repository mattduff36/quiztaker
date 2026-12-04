/** A point-in-time sample from the Linux helper's own cgroup v2 service. */
export interface VmPressure {
  sampledAt: string;
  memoryBytes: number;
  memoryHighBytes: number | null;
  memoryMaxBytes: number | null;
  memoryStallPercent10s: number | null;
  oomKills: number | null;
  cpuThrottledPeriodsPercent: number | null;
  cpuSampleSeconds: number | null;
}
