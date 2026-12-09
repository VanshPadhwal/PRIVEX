import { useEffect, useState } from 'react';
import { orgApi } from '../api/org';
import { useStore } from '../context/AppStore';

let cache: { orgId: number; isDemo: boolean } | null = null;
let inflight: Promise<boolean> | null = null;

/**
 * Is the signed-in organisation the seeded demonstration organisation (fictional people and
 * synthetic usage statistics)? Read once per organisation from GET /api/org. The server's demo
 * mode (demo clock) is a separate switch and also counts.
 */
export function useOrgIsDemo(): boolean {
  const { state, auth } = useStore();
  const orgId = auth.me?.organization.id ?? null;
  const [isDemo, setIsDemo] = useState(() => (cache && cache.orgId === orgId ? cache.isDemo : false));
  useEffect(() => {
    if (orgId === null) return;
    if (cache && cache.orgId === orgId) { setIsDemo(cache.isDemo); return; }
    let live = true;
    inflight ??= orgApi.get().then((o) => o.isDemo).catch(() => false).finally(() => { inflight = null; });
    void inflight.then((v) => {
      cache = { orgId, isDemo: v };
      if (live) setIsDemo(v);
    });
    return () => { live = false; };
  }, [orgId]);
  return Boolean(state.demoMode) || isDemo;
}
