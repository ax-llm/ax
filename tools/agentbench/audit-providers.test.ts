import { expect, it } from 'vitest';
import { selectAuditProviders } from './audit-providers.js';

it('requires an explicit flag to include Jev in live or scripted runs', () => {
  expect(selectAuditProviders([]).withJev).toBe(false);
  expect(selectAuditProviders(['--live'])).toEqual({
    withJev: false,
    jevOnly: false,
  });
  expect(selectAuditProviders(['--luna-only']).withJev).toBe(false);
  expect(selectAuditProviders(['--with-jev'])).toEqual({
    withJev: true,
    jevOnly: false,
  });
});

it('limits standalone Jev to the flow audit', () => {
  expect(() => selectAuditProviders(['--jev-only'])).toThrow('need Luna');
  expect(selectAuditProviders(['--jev-only'], true)).toEqual({
    withJev: true,
    jevOnly: true,
  });
});

it.each([
  ['--with-jev', '--luna-only'],
  ['--jev-only', '--with-jev'],
  ['--jev-only', '--luna-only'],
  ['--split-prompts', '--with-jev'],
])('rejects conflicting flags %s and %s', (first, second) => {
  expect(() => selectAuditProviders([first, second], true)).toThrow(
    'Conflicting'
  );
});
