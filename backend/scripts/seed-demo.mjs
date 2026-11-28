import { config } from 'dotenv';
import { Client } from 'pg';

config({ quiet: true });

const catalog = [
  {
    name: 'Süt Ürünleri',
    slug: 'sut-urunleri',
    products: [
      {
        name: 'Tam Yağlı Süt 1 L',
        slug: 'tam-yagli-sut-1-l',
        description: 'Tekay tam yağlı süt, 1 litre.',
        price: '49.90',
        purchasePrice: '34.00',
        stock: 80,
      },
      {
        name: 'Yoğurt 1 kg',
        slug: 'yogurt-1-kg',
        description: 'Tekay yoğurt, 1 kilogram.',
        price: '89.90',
        purchasePrice: '61.00',
        stock: 70,
      },
      {
        name: 'Beyaz Peynir 500 g',
        slug: 'beyaz-peynir-500-g',
        description: 'Tekay beyaz peynir, 500 gram.',
        price: '149.90',
        purchasePrice: '105.00',
        stock: 35,
      },
    ],
  },
  {
    name: 'Meyve ve Sebze',
    slug: 'meyve-ve-sebze',
    products: [
      {
        name: 'Elma 1 kg',
        slug: 'elma-1-kg',
        description: 'Tekay elma, 1 kilogram.',
        price: '39.90',
        purchasePrice: '24.00',
        stock: 65,
      },
    ],
  },
  { name: 'İçecekler', slug: 'icecekler', products: [] },
];

function localConnectionString() {
  const connectionString = process.env.DATABASE_URL;
  const url = URL.parse(connectionString ?? '');
  if (
    process.env.NODE_ENV === 'production' ||
    !url ||
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.pathname !== '/sepetim' ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      'Demo verisi için DATABASE_URL yerel geliştirme veritabanı sepetim’i göstermeli. backend/.env dosyasını kontrol et.',
    );
  }
  return connectionString;
}

async function seedDemo() {
  const client = new Client({ connectionString: localConnectionString() });
  try {
    await client.connect();
    await client.query('BEGIN');

    let categoriesAdded = 0;
    let productsAdded = 0;
    for (const category of catalog) {
      const categoryInsert = await client.query(
        'INSERT INTO categories (name, slug) VALUES ($1, $2) ON CONFLICT (slug) DO NOTHING',
        [category.name, category.slug],
      );
      categoriesAdded += categoryInsert.rowCount;
      for (const product of category.products) {
        const productInsert = await client.query(
          `INSERT INTO products
             (name, slug, description, price, purchase_price, stock, image_url, category_id)
           SELECT $1, $2, $3, $4, $5, $6, $7, id
           FROM categories WHERE slug = $8
           ON CONFLICT (slug) DO NOTHING`,
          [
            product.name,
            product.slug,
            product.description,
            product.price,
            product.purchasePrice,
            product.stock,
            '/tekay/' + product.slug + '.webp',
            category.slug,
          ],
        );
        productsAdded += productInsert.rowCount;
      }
    }

    await client.query('COMMIT');
    console.log(
      `Demo kataloğu hazır. ${categoriesAdded} yeni kategori, ${productsAdded} yeni ürün.`,
    );
  } finally {
    // PostgreSQL rolls back any open transaction when this connection closes.
    await client.end();
  }
}

try {
  await seedDemo();
} catch (error) {
  console.error(
    error.code
      ? `Demo kataloğu yüklenemedi (${error.code}). Veritabanını başlat ve migration’ları uygula.`
      : error.message,
  );
  process.exitCode = 1;
}
