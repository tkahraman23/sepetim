type DemoSaleItem = {
  productName: string;
  quantity: number;
  unitPrice: string;
  unitCost: string;
};

type DemoPurchaseItem = {
  productName: string;
  quantity: number;
  unitCost: string;
};

// All fixtures are independent of the real catalog and never change inventory.
function cents(value: string): bigint {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

function money(value: bigint): string {
  const absolute = value < 0n ? -value : value;
  return `${value < 0n ? '-' : ''}${absolute / 100n}.${(absolute % 100n).toString().padStart(2, '0')}`;
}

function sumItems(
  items: DemoSaleItem[],
  field: 'unitPrice' | 'unitCost',
): bigint {
  return items.reduce(
    (total, item) => total + cents(item[field]) * BigInt(item.quantity),
    0n,
  );
}

export function buildDemoReport(now = new Date()) {
  const localDay = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const today = new Date(`${localDay}T12:00:00+03:00`);
  const day = (daysAgo: number) => {
    const date = new Date(today);
    date.setUTCDate(date.getUTCDate() - daysAgo);
    return date.toISOString().slice(0, 10);
  };
  const milk = {
    productName: 'Örnek Süt 1 L',
    unitPrice: '49.90',
    unitCost: '36.00',
  };
  const yogurt = {
    productName: 'Örnek Yoğurt 1 kg',
    unitPrice: '89.90',
    unitCost: '66.00',
  };
  const cheese = {
    productName: 'Örnek Beyaz Peynir 500 g',
    unitPrice: '149.90',
    unitCost: '112.00',
  };
  const apple = {
    productName: 'Örnek Elma 1 kg',
    unitPrice: '39.90',
    unitCost: '27.00',
  };
  const fixtures: Array<{
    daysAgo: number;
    customer: string;
    items: DemoSaleItem[];
  }> = [
    {
      daysAgo: 6,
      customer: 'Örnek müşteri 1',
      items: [
        { ...milk, quantity: 8 },
        { ...yogurt, quantity: 3 },
      ],
    },
    {
      daysAgo: 5,
      customer: 'Örnek müşteri 2',
      items: [
        { ...cheese, quantity: 4 },
        { ...apple, quantity: 6 },
      ],
    },
    {
      daysAgo: 4,
      customer: 'Örnek müşteri 3',
      items: [{ ...milk, unitPrice: '29.90', quantity: 12 }],
    },
    {
      daysAgo: 3,
      customer: 'Örnek müşteri 4',
      items: [
        { ...yogurt, quantity: 5 },
        { ...apple, quantity: 10 },
      ],
    },
    {
      daysAgo: 2,
      customer: 'Örnek müşteri 5',
      items: [
        { ...cheese, quantity: 6 },
        { ...milk, quantity: 10 },
      ],
    },
    {
      daysAgo: 1,
      customer: 'Örnek müşteri 6',
      items: [
        { ...apple, quantity: 15 },
        { ...yogurt, quantity: 4 },
      ],
    },
    {
      daysAgo: 0,
      customer: 'Örnek müşteri 7',
      items: [
        { ...milk, quantity: 6 },
        { ...cheese, quantity: 3 },
      ],
    },
    {
      daysAgo: 0,
      customer: 'Örnek müşteri 8',
      items: [
        { ...yogurt, quantity: 2 },
        { ...apple, quantity: 5 },
      ],
    },
  ];
  const recentSales = fixtures
    .map((fixture, index) => {
      const revenue = sumItems(fixture.items, 'unitPrice');
      const cost = sumItems(fixture.items, 'unitCost');
      return {
        id: `DEMO-SAT-${String(index + 1).padStart(3, '0')}`,
        date: `${day(fixture.daysAgo)}T${index % 2 ? '16:30' : '10:15'}:00+03:00`,
        customer: fixture.customer,
        items: fixture.items,
        total: money(revenue),
        cost: money(cost),
        grossProfit: money(revenue - cost),
      };
    })
    .sort((left, right) => right.date.localeCompare(left.date));

  const dailySales = Array.from({ length: 7 }, (_, index) => {
    const date = day(6 - index);
    const sales = recentSales.filter((sale) => sale.date.startsWith(date));
    const revenue = sales.reduce(
      (total, sale) => total + cents(sale.total),
      0n,
    );
    const cost = sales.reduce((total, sale) => total + cents(sale.cost), 0n);
    return {
      date,
      revenue: money(revenue),
      cost: money(cost),
      grossProfit: money(revenue - cost),
      quantity: sales.reduce(
        (total, sale) =>
          total + sale.items.reduce((count, item) => count + item.quantity, 0),
        0,
      ),
      orderCount: sales.length,
    };
  });
  const revenue = dailySales.reduce(
    (total, entry) => total + cents(entry.revenue),
    0n,
  );
  const cost = dailySales.reduce(
    (total, entry) => total + cents(entry.cost),
    0n,
  );

  const purchaseFixtures: Array<{
    daysAgo: number;
    supplier: string;
    status: 'DELIVERED' | 'PENDING';
    items: DemoPurchaseItem[];
  }> = [
    {
      daysAgo: 0,
      supplier: 'Örnek Süt Tedarikçisi',
      status: 'PENDING',
      items: [
        { productName: milk.productName, quantity: 48, unitCost: '36.00' },
      ],
    },
    {
      daysAgo: 1,
      supplier: 'Örnek Manav Tedarikçisi',
      status: 'DELIVERED',
      items: [
        { productName: apple.productName, quantity: 60, unitCost: '27.00' },
      ],
    },
    {
      daysAgo: 3,
      supplier: 'Örnek Süt Tedarikçisi',
      status: 'DELIVERED',
      items: [
        { productName: yogurt.productName, quantity: 24, unitCost: '66.00' },
        { productName: cheese.productName, quantity: 12, unitCost: '112.00' },
      ],
    },
    {
      daysAgo: 5,
      supplier: 'Örnek Süt Tedarikçisi',
      status: 'DELIVERED',
      items: [
        { productName: milk.productName, quantity: 72, unitCost: '36.00' },
      ],
    },
  ];
  const purchases = purchaseFixtures.map((purchase, index) => ({
    id: `DEMO-ALM-${String(index + 1).padStart(3, '0')}`,
    date: `${day(purchase.daysAgo)}T09:00:00+03:00`,
    supplier: purchase.supplier,
    status: purchase.status,
    items: purchase.items,
    total: money(
      purchase.items.reduce(
        (total, item) => total + cents(item.unitCost) * BigInt(item.quantity),
        0n,
      ),
    ),
  }));
  return {
    isDemo: true as const,
    currency: 'TRY' as const,
    period: { from: day(6), to: day(0) },
    summary: {
      revenue: money(revenue),
      cost: money(cost),
      grossProfit: money(revenue - cost),
      soldQuantity: dailySales.reduce(
        (total, entry) => total + entry.quantity,
        0,
      ),
      orderCount: recentSales.length,
    },
    dailySales,
    recentSales,
    purchases,
  };
}
