// /campaigns/<id> matches only campaign ids (UUIDs), so /campaigns/stash and
// other old addresses fall through to the old-address redirect (#214).
import { CAMPAIGN_ID } from '#lib/campaigns/paths.ts';

export const match = (param: string) => CAMPAIGN_ID.test(param);
