import { expect, it } from 'vitest';
import { addGameDays, gameDayNumber, gameDaysBetween, isGameDate } from './dates.ts';

it('counts from the GM start date with Day 1 and handles month and leap-year boundaries', () => {
  expect(gameDayNumber('2044-02-28', '2044-02-28')).toBe(1);
  expect(gameDayNumber('2044-02-28', '2044-03-01')).toBe(3);
  expect(gameDaysBetween('2044-02-28', '2044-03-01')).toBe(2);
  expect(addGameDays('2044-02-28', 1)).toBe('2044-02-29');
  expect(addGameDays('2045-03-03', -2)).toBe('2045-03-01');
});

it('rejects invalid date strings instead of normalizing them', () => {
  expect(isGameDate('2045-02-29')).toBe(false);
  expect(isGameDate('2044-02-29')).toBe(true);
  expect(isGameDate('2045-03-01T12:00:00Z')).toBe(false);
});
