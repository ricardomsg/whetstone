import { learnOn } from '$lib/server/learn';

/** Learn is in the navigation only where it is set up. */
export const load = () => ({ learn: learnOn() });
