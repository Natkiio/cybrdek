import { describe, expect, it } from 'vitest';
import {
	addMonth,
	changeCash,
	costProblem,
	dueStatus,
	ebOf,
	EMPTY_UPKEEP,
	isDate,
	localToday,
	MAX_COSTS,
	MAX_LOG,
	monthlyTotal,
	needsReminder,
	payMonth,
	upkeepOf,
	type Upkeep
} from './upkeep.ts';

const rent: Upkeep = {
	costs: [
		{ id: 'a', label: 'Rent', monthly: 500 },
		{ id: 'b', label: 'Food', monthly: 300 }
	],
	paidUntil: '2045-03-10',
	log: []
};

describe('reading from extra', () => {
	it('reads cash and drops anything malformed', () => {
		expect(ebOf({ eb: 250 })).toBe(250);
		expect(ebOf({ eb: -5 })).toBe(0);
		expect(ebOf({ eb: 1.5 })).toBe(0);
		expect(ebOf({})).toBe(0);
		expect(upkeepOf({})).toEqual(EMPTY_UPKEEP);
		expect(
			upkeepOf({
				upkeep: {
					costs: [{ id: 'a', label: 'Rent', monthly: 500 }, { id: 'b', label: '', monthly: 5 }, 'junk'],
					paidUntil: '2045-02-30',
					log: [{ date: '2045-01-01', amount: -500, note: 'Rent' }, { date: 'x' }]
				}
			})
		).toEqual({
			costs: [{ id: 'a', label: 'Rent', monthly: 500 }],
			paidUntil: null,
			log: [{ date: '2045-01-01', amount: -500, note: 'Rent' }]
		});
	});

	it('checks real calendar days', () => {
		expect(isDate('2045-02-28')).toBe(true);
		expect(isDate('2044-02-29')).toBe(true);
		expect(isDate('2045-02-29')).toBe(false);
		expect(isDate('2045-2-1')).toBe(false);
	});
});

describe('months', () => {
	it('moves to the same day next month, clamped to the month end', () => {
		expect(addMonth('2045-03-10')).toBe('2045-04-10');
		expect(addMonth('2045-01-31')).toBe('2045-02-28');
		expect(addMonth('2044-01-31')).toBe('2044-02-29');
		expect(addMonth('2045-12-15')).toBe('2046-01-15');
	});

	it('adds up every cost', () => {
		expect(monthlyTotal(rent)).toBe(800);
		expect(monthlyTotal(EMPTY_UPKEEP)).toBe(0);
	});
});

describe('when it is due', () => {
	it('counts days left, then days overdue', () => {
		expect(dueStatus(EMPTY_UPKEEP, '2045-03-01')).toEqual({ kind: 'none' });
		expect(dueStatus({ ...rent, paidUntil: null }, '2045-03-01')).toEqual({ kind: 'unset' });
		expect(dueStatus(rent, '2045-03-01')).toEqual({ kind: 'paid', days: 9 });
		expect(dueStatus(rent, '2045-03-10')).toEqual({ kind: 'due', days: 0 });
		expect(dueStatus(rent, '2045-03-14')).toEqual({ kind: 'due', days: 4 });
	});

	it('reminds a few days ahead and once it is due', () => {
		expect(needsReminder(dueStatus(rent, '2045-03-01'))).toBe(false);
		expect(needsReminder(dueStatus(rent, '2045-03-07'))).toBe(true);
		expect(needsReminder(dueStatus(rent, '2045-03-12'))).toBe(true);
		expect(needsReminder({ kind: 'unset' })).toBe(false);
	});

	it("gives today's date in local time", () => {
		expect(localToday(new Date(2045, 0, 5, 23, 30))).toBe('2045-01-05');
	});
});

describe('paying', () => {
	it('pays a month from where the last one ended and logs it', () => {
		const result = payMonth(1000, rent, '2045-03-12');
		expect(result).toEqual({
			ok: true,
			eb: 200,
			upkeep: { ...rent, paidUntil: '2045-04-10', log: [{ date: '2045-03-12', amount: -800, note: 'Month to 2045-04-10' }] }
		});
	});

	it('starts from today when nothing was paid yet', () => {
		const result = payMonth(800, { ...rent, paidUntil: null }, '2045-03-12');
		expect(result.ok && result.upkeep.paidUntil).toBe('2045-04-12');
	});

	it("won't pay with too little cash or nothing to pay", () => {
		expect(payMonth(799, rent, '2045-03-12')).toEqual({ ok: false, reason: 'Needs 800 eb; you have 799.' });
		expect(payMonth(799, EMPTY_UPKEEP, '2045-03-12').ok).toBe(false);
	});
});

describe('cash changes', () => {
	it('gains and spends, with a note', () => {
		const gained = changeCash(100, rent, 50, ' Job pay ', '2045-03-01');
		expect(gained).toEqual({ ok: true, eb: 150, upkeep: { ...rent, log: [{ date: '2045-03-01', amount: 50, note: 'Job pay' }] } });
		const spent = changeCash(100, rent, -40, '', '2045-03-01');
		expect(spent.ok && spent.upkeep.log[0].note).toBe('Spent');
	});

	it("can't overspend or take nonsense", () => {
		expect(changeCash(10, rent, -11, '', '2045-03-01')).toEqual({ ok: false, reason: 'Only 10 eb on hand.' });
		expect(changeCash(10, rent, 0, '', '2045-03-01').ok).toBe(false);
		expect(changeCash(10, rent, 1.5, '', '2045-03-01').ok).toBe(false);
	});

	it('keeps only the newest entries', () => {
		let upkeep = rent;
		let eb = 0;
		for (let i = 0; i < MAX_LOG + 5; i++) {
			const r = changeCash(eb, upkeep, 1, `n${i}`, '2045-03-01');
			if (!r.ok) throw new Error(r.reason);
			({ eb, upkeep } = r);
		}
		expect(upkeep.log).toHaveLength(MAX_LOG);
		expect(upkeep.log.at(-1)?.note).toBe(`n${MAX_LOG + 4}`);
	});
});

describe('adding a cost', () => {
	it('explains what is wrong', () => {
		expect(costProblem('Rent', 500, 0)).toBeNull();
		expect(costProblem(' ', 500, 0)).toMatch(/Name/);
		expect(costProblem('Rent', null, 0)).toMatch(/whole eb/);
		expect(costProblem('Rent', -1, 0)).toMatch(/whole eb/);
		expect(costProblem('Rent', 500, MAX_COSTS)).toMatch(/Up to/);
	});
});
