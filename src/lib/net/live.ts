import { supabase } from '#lib/supabase/client.ts';
import type { PlayerFloor, RevealedGraph } from '#lib/net/architecture.ts';

export interface LiveRun extends RevealedGraph {
  architectureId: string;
  architectureName: string;
  runnerName: string;
  isRunner: boolean;
  isGm: boolean;
  floorId: string | null;
  arrivalFrom?: string;
  positionLabel: string | null;
  jackedIn: boolean;
  spent: number;
  floors: PlayerFloor[];
}
type Result<T> = { value: T; error?: never } | { value?: never; error: string };

export async function readLiveRun(campaign: string): Promise<Result<LiveRun | null>> {
  const { data, error } = await supabase().rpc('net_live_run_view', { campaign })
    .abortSignal(AbortSignal.timeout(10_000));
  return error ? { error: 'The table view needs a connection and campaign membership.' }
    : { value: (data?.run ?? null) as LiveRun | null };
}

export async function startLiveRun(campaign: string, architecture: string, runner: string, characterId: string): Promise<string | null> {
  const { error } = await supabase().rpc('start_net_live_run', {
    campaign, architecture, runner, character_id: characterId
  }).abortSignal(AbortSignal.timeout(10_000));
  return error ? (error.code === '23514' ? error.message : 'Only the GM can start a run with a campaign Netrunner and a revealed Architecture.') : null;
}

export async function endLiveRun(campaign: string): Promise<string | null> {
  const { error } = await supabase().rpc('end_net_live_run', { campaign })
    .abortSignal(AbortSignal.timeout(10_000));
  return error ? 'Could not end the run. Check the connection and your GM role.' : null;
}

/** Realtime signals carry only a revision; every refresh goes through the redacted RPC. */
export function watchLiveRun(campaign: string, refresh: () => void): () => void {
  const client = supabase();
  const channel = client.channel(`net-live:${campaign}:${crypto.randomUUID()}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'net_live_run_updates', filter: `campaign_id=eq.${campaign}` }, refresh)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'net_architecture_updates', filter: `campaign_id=eq.${campaign}` }, refresh)
    .subscribe((status) => { if (status === 'SUBSCRIBED') refresh(); });
  const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
  const onOnline = () => refresh();
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', onOnline);
  const timer = window.setInterval(() => { if (navigator.onLine && document.visibilityState === 'visible') refresh(); }, 5000);
  refresh();
  return () => {
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', onOnline);
    void client.removeChannel(channel);
  };
}
