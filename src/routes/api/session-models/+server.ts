import { json } from '@sveltejs/kit';
import { getSettings } from '$lib/server/settings';
import { setSessionModels } from '$lib/server/feedback';

/** The models a coding session can run on, as the last session reported them. */
export const GET = () => json(getSettings().sessionModels ?? { at: null, models: [] });

/** A coding session reports them: T3 Code's orchestrator_capabilities answer as it stands, or a list of { provider, id, label }. */
export const POST = async ({ request }) => json({ models: setSessionModels(await request.json().catch(() => null)) });
