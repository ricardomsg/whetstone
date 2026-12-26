import { view } from '$lib/server/learn';

export const load = ({ params }) => view(params.topic);
