# Sepetim

Sepetim bir online market demosu. Müşteriler ürünleri arayabilir, sepetlerini farklı cihazlarda kullanabilir, teslimat adresi seçebilir ve iyzico Sandbox üzerinden test siparişi verebilir. Yönetici panelinde ürünler, kategoriler, stok, sipariş, tam iade ve satış raporları yönetilir. Teslimat takibi demo verisiyle çalışır.

- Frontend: React, TypeScript ve Vite
- Backend: NestJS, Prisma ve PostgreSQL
- Geliştirme araçları: Docker Compose, Mailpit ve iyzico Sandbox

## Yerel kurulum

Ubuntu/WSL terminali, Node.js 24 ve Docker Compose gerekir. Aşağıdaki adımları depoyu klonladıktan sonra depo kökünden çalıştır. `nvm` kullanıyorsan `nvm install && nvm use` komutu sürümü `.nvmrc` dosyasından alır.

### 1. Yerel ayarlar ve servisler

```bash
test -f .env || cp .env.example .env
test -f backend/.env || cp backend/.env.example backend/.env
```

Kökteki `.env` dosyasındaki `POSTGRES_PASSWORD` ile `backend/.env` içindeki `DATABASE_URL` parolasını aynı yerel değerle değiştir. URL’de özel karakter içeren parolayı URL kodlu yaz. Mevcut Postgres verisini kullanıyorsan o veritabanının parolasını gir.

```bash
docker compose up -d --wait db mailpit
```

### 2. Backend ve demo kataloğu

```bash
cd backend
npm ci
npm exec -- prisma generate --config prisma7.config.ts
npm exec -- prisma migrate deploy --config prisma7.config.ts
npm run db:seed
npm run start:dev
```

`db:seed` üç kategori ve dört Tekay ürünü yükler. İkinci kez çalıştırıldığında mevcut kategorileri, fiyatları veya stokları değiştirmez. Hesapları uygulamadan oluşturursun.

### 3. Frontend ve hesaplar

Depo kökünden açtığın ayrı terminalde:

```bash
cd frontend
npm ci
npm run dev
```

Uygulamayı [localhost:5173](http://localhost:5173) adresinde aç ve **Kayıt ol** ile müşteri hesabı oluştur. Yönetici hesabı için ayrı bir e-posta kullanarak `backend` klasöründe `npm run create:admin` çalıştır.

Backend `localhost:3000` adresinde çalışır. Parola sıfırlama mesajlarını [Mailpit](http://localhost:8025) ekranında görebilirsin. Müşteri girişi, katalog, adres ve sepeti ilk kurulumla deneyebilirsin. Ödeme denemesi için [iyzico Sandbox kurulumunu](backend/docs/iyzico-sandbox.md) tamamla ve iyzico test kartı kullan.

## Testler

İlk E2E çalıştırmanda, kök klasörde ayrı test veritabanını oluştur. Zaten varsa `createdb` komutunu atla.

```bash
docker compose exec -T db createdb -U sepetim sepetim_test
test -f backend/.env.test || cp backend/.env.test.example backend/.env.test
```

`backend/.env.test` içindeki parolayı yerel Postgres parolanla eşleştir. Ardından depo kökünden:

```bash
cd backend
test_database_url="$(env -u DATABASE_URL node --env-file=.env.test -p \
  'const url = new URL(process.env.DATABASE_URL); if (url.pathname !== "/sepetim_test") throw Error("sepetim_test gerekli"); url.href')" && \
  DATABASE_URL="$test_database_url" npm exec -- prisma migrate deploy --config prisma7.config.ts
unset test_database_url
npm run lint
npm test
npm run test:e2e
npm run test:callback-proxy
npm run build

cd ../frontend
npm run lint
npm test
npm run build
```

GitLab CI, dal push’larında ve merge request’lerde backend ile frontend kontrollerini çalıştırır. Backend entegrasyon testleri geçici bir PostgreSQL 18 servisini ve sahte iyzico sağlayıcısını kullanır. Pipeline için Docker imajı ve servisleri destekleyen bir GitLab runner gerekir.

## Ayrıntılar

- [Hesaplar ve oturumlar](backend/docs/accounts.md)
- [Sipariş ve stok](backend/docs/orders.md)
- [iyzico Sandbox](backend/docs/iyzico-sandbox.md)
- [Yönetici kataloğu](backend/docs/admin-catalog.md)
