import type { VmPressure } from '@quiztaker/core';

const mib = (bytes: number) => Math.round(bytes / 1048576).toLocaleString('en-GB') + ' MiB';
const limit = (bytes: number | null) => bytes === null ? 'Unlimited' : mib(bytes);
const percent = (n: number | null) => n === null ? 'Unavailable' : n.toFixed(1) + '%';

export function VmPressurePanel({ sample }: { sample?: VmPressure | null }) {
  return <section className="rounded-lg border bg-white p-4">
    <h2 className="font-semibold">VM service pressure</h2>
    {sample ? <>
      <p className="mt-1 text-sm text-slate-600">Last reading <time dateTime={sample.sampledAt}>{new Date(sample.sampledAt).toLocaleString('en-GB',{timeZone:'Europe/London'})} UK time</time></p>
      <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {[
          ['Service memory',mib(sample.memoryBytes)],
          ['Memory throttle threshold',limit(sample.memoryHighBytes)],
          ['Memory ceiling',limit(sample.memoryMaxBytes)],
          ['Time stalled on memory, last 10 s',percent(sample.memoryStallPercent10s)],
          ['Out-of-memory kills since service start',sample.oomKills ?? 'Unavailable'],
          [sample.cpuSampleSeconds ? `CPU periods throttled, last ${sample.cpuSampleSeconds} s` : 'CPU periods throttled',percent(sample.cpuThrottledPeriodsPercent)],
        ].map(([label,value])=><div key={label}><dt className="text-slate-600">{label}</dt><dd className="font-medium tabular-nums">{value}</dd></div>)}
      </dl>
    </> : <p className="mt-1 text-sm text-slate-600">The helper has not reported service pressure readings.</p>}
  </section>;
}
