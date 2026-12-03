import { describe, it, expect } from 'vitest';
import { titleKey } from './titleKey';

describe('titleKey', () => {
  it('folds case, trims, and collapses whitespace', () => {
    expect(titleKey('  IoT Based   System ')).toBe('iot based system');
    expect(titleKey('IOT BASED SYSTEM')).toBe('iot based system');
    expect(titleKey('IoT Based System')).toBe(titleKey('iot based system'));
  });

  it('treats punctuation and hyphens as word boundaries, never joining words', () => {
    expect(titleKey('IoT-Based System.')).toBe('iot based system');
    expect(titleKey('COVID-19')).toBe('covid 19');
    expect(titleKey('A Study: Methods & Results')).toBe('a study methods results');
  });

  it('folds accents and non-breaking / zero-width spaces', () => {
    expect(titleKey('Café Réseau')).toBe('cafe reseau');
    expect(titleKey('deep​learning')).toBe('deep learning');
  });

  it('matches two titles that differ only in case, spacing or punctuation', () => {
    expect(titleKey('Machine-Learning,  A Survey')).toBe(titleKey('machine learning a survey'));
  });

  it('is empty for blank / nullish input', () => {
    expect(titleKey('')).toBe('');
    expect(titleKey(null)).toBe('');
    expect(titleKey(undefined)).toBe('');
    expect(titleKey('   ')).toBe('');
  });
});
