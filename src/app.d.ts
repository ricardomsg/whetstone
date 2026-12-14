// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		interface Error {
			message: string;
			/** For a refused E1 prompt answer: the lines of the material it holds as they stand. */
			pasted?: string[];
		}
		interface Locals {
			/** Tailscale Serve vouched for the configured account on this request. */
			viaTailscale: boolean;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
