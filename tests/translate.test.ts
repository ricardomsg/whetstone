import { describe, it, expect } from 'vitest';
import { matchTranslation, isTrap, isCue } from '../src/lib/core/translate';

describe('A8 translation answers', () => {
	it('are compared without a leading article or "to", take a listed rendering and an inflection the sentence needs, and no look-alike', () => {
		expect(matchTranslation('o prazo', 'prazo')).toBe('exact');
		expect(matchTranslation('desistir', 'abandonar', ['desistir'])).toBe('exact');
		expect(matchTranslation('adiaram', 'adiar')).toBe('form');
		expect(matchTranslation('sensível', 'sensato')).toBe('none');
	});
	it('spots the false friend and the English word typed back', () => {
		expect(isTrap('Atualmente', 'atualmente')).toBe(true);
		expect(isCue('the deadline', 'deadline')).toBe(true);
	});
});
