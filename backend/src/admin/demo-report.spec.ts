import { buildDemoReport } from './demo-report.js';

describe('Demo report dates', () => {
  it.each([
    ['2026-10-21T20:59:59Z', '2026-10-15', '2026-10-21'],
    ['2026-10-21T21:00:00Z', '2026-10-16', '2026-10-22'],
    ['2026-01-01T00:00:00Z', '2025-12-26', '2026-01-01'],
  ])('uses the Istanbul calendar day for %s', (instant, from, to) => {
    const report = buildDemoReport(new Date(instant));
    expect(report.period).toEqual({ from, to });
    expect(report.dailySales).toHaveLength(7);
    expect(report.dailySales[0].date).toBe(from);
    expect(report.dailySales[6].date).toBe(to);
    for (const sale of report.recentSales) {
      expect(sale.date.slice(0, 10) >= from).toBe(true);
      expect(sale.date.slice(0, 10) <= to).toBe(true);
    }
  });
});
