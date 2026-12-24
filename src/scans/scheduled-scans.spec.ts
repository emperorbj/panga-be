import { getNextScanAt } from './scheduled-scans.js';

const at = (text: string) => new Date(`2026-12-${text}Z`);

describe('getNextScanAt', () => {
  it.each([
    ['DAILY', 'a little late', '24T10:07', '25T10:00'],
    ['DAILY', 'exactly on time', '24T10:00', '25T10:00'],
    ['DAILY', 'off for three days', '27T15:00', '28T10:00'],
    ['WEEKLY', 'a little late', '24T10:07', '31T10:00'],
  ] as const)(
    'keeps the time of day: %s, %s',
    (schedule, _label, now, next) => {
      expect(getNextScanAt(schedule, at('24T10:00'), at(now))).toEqual(
        at(next),
      );
    },
  );
});
