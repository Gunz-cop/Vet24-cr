/** Run-local host cooldown. No disk, network, timers, background tasks or retry
 * queue. Share one instance across every batch/branch of a controlled run.
 * A restart does NOT carry state: a live operator must restore verified
 * deadlines privately or stop; no persistent runner is enabled here. */
export type DeferredCode='rate_limited'|'temporary_failure';
export type HostPause={code:DeferredCode;retryAt:string};
export const DEFAULT_COOLDOWN_MS=15*60_000;
export const MIN_COOLDOWN_MS=60_000;
export class HostCooldowns {
  private readonly entries=new Map<string,HostPause>();
  private lastClock=-Infinity;
  private time(now:Date):number {
    const t=now.getTime();
    if(!Number.isFinite(t)||t<this.lastClock)throw Error('invalid_or_regressed_clock');
    this.lastClock=t;
    return t;
  }
  private host(url:string):string{
    return new URL(url).hostname.toLowerCase().replace(/\.$/,'');
  }
  get(url:string,now:Date):HostPause|null{
    const t=this.time(now),host=this.host(url),pause=this.entries.get(host);
    if(!pause)return null;
    if(Date.parse(pause.retryAt)<=t){this.entries.delete(host);return null;}
    return {...pause};
  }
  defer(url:string,code:DeferredCode,retryAt:string|null,now:Date):HostPause{
    const t=this.time(now),host=this.host(url),parsed=retryAt===null?NaN:Date.parse(retryAt);
    const requested=Number.isFinite(parsed)?Math.max(t+MIN_COOLDOWN_MS,parsed):t+DEFAULT_COOLDOWN_MS;
    const until=Math.max(requested,Date.parse(this.entries.get(host)?.retryAt??'')||0);
    if(!Number.isFinite(until)||until>8.64e15)throw Error('invalid_cooldown');
    const pause:HostPause={code,retryAt:new Date(until).toISOString()};
    this.entries.set(host,pause);
    return {...pause};
  }
}
