import type { NetConnection, RevealedGraph } from './architecture.ts';

/** A merge sits below its deepest predecessor, independent of the GM's list order. */
export function staircaseRows<T extends { id: string }>(floors: T[], edges: NetConnection[]): T[][] {
	const incoming = new Map(floors.map(f => [f.id, 0]));
	const exits = new Map(floors.map(f => [f.id, [] as string[]]));
	const depths = new Map<string, number>();
	for (const { from, to } of edges) {
		if (!incoming.has(from) || !incoming.has(to)) continue;
		exits.get(from)!.push(to);
		incoming.set(to, incoming.get(to)! + 1);
	}
	const queue = floors.filter(f => !incoming.get(f.id)).map(f => f.id);
	for (const id of queue) {
		const nextDepth = (depths.get(id) ?? 0) + 1;
		for (const to of exits.get(id)!) {
			depths.set(to, Math.max(depths.get(to) ?? 0, nextDepth));
			incoming.set(to, incoming.get(to)! - 1);
			if (!incoming.get(to)) queue.push(to);
		}
	}
	const rows: T[][] = [];
	for (const floor of floors) (rows[depths.get(floor.id) ?? 0] ??= []).push(floor);
	return rows;
}

/** Descending uses an open outgoing passage. Retreat follows the passage the runner arrived through. */
export function canFollow(graph: RevealedGraph, from: string | null, to: string, previous?: string): boolean {
	if (from === null) return graph.entranceId === to;
	return (graph.connections ?? []).some(edge =>
		(to === previous && edge.to === from && edge.from === to) ||
		(edge.from === from && edge.to === to && !graph.lockedExits?.includes(from)));
}

export function revealedGraph(
	graph: RevealedGraph,
	floors: { id: string; exitLocked?: boolean }[],
	fullOrder?: { id: string; exitLocked?: boolean }[]
): RevealedGraph {
	if (!graph.connections) return {};
	const lockedExits = graph.lockedExits ?? floors.filter(f => f.exitLocked).map(f => f.id);
	if (fullOrder && !fullOrder.some(f => f.exitLocked) && graph.entranceId === (fullOrder[0]?.id ?? null) &&
		graph.connections.length === Math.max(0, fullOrder.length - 1) &&
		fullOrder.slice(1).every((f, i) => graph.connections!.some(e => e.from === fullOrder[i].id && e.to === f.id))) return {};
	const visible = new Set(floors.map(f => f.id));
	return {
		entranceId: visible.has(graph.entranceId ?? '') ? graph.entranceId : null,
		connections: graph.connections.filter(e => visible.has(e.from) && visible.has(e.to)),
		lockedExits: lockedExits.filter(id => visible.has(id))
	};
}
