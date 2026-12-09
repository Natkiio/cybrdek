import type { NetConnection } from './architecture.ts';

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
