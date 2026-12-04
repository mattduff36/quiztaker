import test from 'node:test';
import assert from 'node:assert/strict';
import { basename } from 'node:path';
import { VmPressureSampler } from '../src/vm-pressure.js';

test('reads the service cgroup, distinguishes unlimited memory and calculates recent CPU throttling',async()=>{
  let now=100_000;
  const files:Record<string,string>={cgroup:'0::/system.slice/vitriol.service\n','memory.current':'900000000','memory.high':'1550000000',
    'memory.max':'max','memory.pressure':'some avg10=19.55 avg60=10.00 total=200\nfull avg10=0.01','memory.events':'high 3\noom 1\noom_kill 1',
    'cpu.stat':'nr_periods 120\nnr_throttled 12'};
  const sampler=new VmPressureSampler(async file=>{
    if(file!=='/proc/self/cgroup')assert.ok(file.replaceAll('\\','/').includes('/sys/fs/cgroup/system.slice/vitriol.service/'));
    const value=files[basename(file)];if(value===undefined)throw new Error('missing');return value;
  },()=>now);
  const first=await sampler.current();
  assert.equal(first?.memoryStallPercent10s,19.55);
  assert.equal(first?.oomKills,1);assert.equal(first?.memoryMaxBytes,null);
  assert.equal(first?.cpuThrottledPeriodsPercent,null);
  files['cpu.stat']='nr_periods 160\nnr_throttled 22';
  assert.equal(await sampler.current(),first);
  now+=10_000;
  assert.equal((await sampler.current())?.cpuThrottledPeriodsPercent,25);
  files['cpu.stat']='nr_periods 5\nnr_throttled 1';delete files['memory.pressure'];now+=10_000;
  const reset=await sampler.current();
  assert.equal(reset?.cpuThrottledPeriodsPercent,null);assert.equal(reset?.memoryStallPercent10s,null);
});

test('unavailable service measurements do not block the heartbeat',async()=>{
  const sampler=new VmPressureSampler(async()=>{throw new Error('unavailable');});
  assert.equal(await sampler.current(),null);
});
