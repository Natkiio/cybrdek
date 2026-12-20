import type { Handle } from '@sveltejs/kit/hooks';
import { MAINTENANCE } from '$app/env/private';
import { maintenanceGate } from '#lib/maintenance.ts';

// Runs before every server request. While MAINTENANCE=1 (Production only, #208)
// it answers with the maintenance page before any page code runs.
export const handle: Handle = ({ event, resolve }) => maintenanceGate(MAINTENANCE, event.request) ?? resolve(event);
