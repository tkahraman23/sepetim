# İyzico Sandbox

Sepetim, gerçek iyzico test API'si ve barındırılan Checkout Form kullanır. API adresi kodda yalnız https://sandbox-api.iyzipay.com olarak sabittir. Canlı anahtar ve canlı ödeme hedefi kabul edilmez; gerçek para tahsil edilmez.

## Kurulum

Sandbox hesabı: https://sandbox-merchant.iyzipay.com/auth/register

Ayarlar > Firma Ayarları > API Anahtarları bölümündeki test anahtarlarını terminalde gizli girişle kaydet:

    cd /home/tarik_kahraman/projects/sepetim/backend
    npm run setup:iyzico-sandbox

Anahtarlar yalnız gitignore kapsamındaki backend/.env dosyasına yazılır. HTTPS adresi henüz hazır değilse boş bırakılabilir. Değerleri sohbete, frontend'e veya Git'e koyma. .env.example değişken isimlerini belgeler.

- IYZICO_SANDBOX_API_KEY ve IYZICO_SANDBOX_SECRET_KEY: sandbox- önekli test kimlik bilgileri.
- IYZICO_SANDBOX_CALLBACK_BASE_URL: yalnız callback aracına yönlenen public HTTPS temel adresi.
- APP_ORIGIN: yerelde http://localhost:5173.
- ENABLE_PAYMENT_SIMULATION: varsayılan false. Eski elle sonuç seçilen ödeme yolu kapalıdır; eski kayıtlar korunur.

Backend'in yeni ayarları okuması için yeniden başlatılması gerekir.

## Yerel HTTPS dönüşü

Callback aracı yalnız 127.0.0.1:4319 üzerinde dinler. Yalnız POST /payments/iyzico/callback/<UUID v4> isteğini 127.0.0.1:3000 adresine iletir. Diğer yollar, yöntemler, query/encoded alias'lar engellenir. Gövde 8 KiB, istek süresi 10 saniye ile sınırlıdır; cookie veya Authorization aktarılmaz.

WSL içinde [Cloudflare’ın resmî Linux sürümünü](https://developers.cloudflare.com/tunnel/downloads/) kur ve `command -v cloudflared` ile PATH üzerinde olduğunu doğrula. Bu kurulum `npm ci` sonrasında korunur. Betik önce PATH üzerindeki aracı arar, ardından varsa eski proje önbelleğindeki kopyayı dener.

Yerel WSL terminalinde kısıtlı aracı ve Quick Tunnel bağlantısını birlikte aç:

    npm run sandbox:start

Komut, daha önce kurulmuş resmî cloudflared aracıyla bağlantıyı açar ve dışarıdan doğrulanan yeni HTTPS adresini yerel `backend/.env` dosyasına yazar. Ardından backend’i yeniden başlat. Quick Tunnel kapanınca adres geçersiz olur. Eski ödeme sayfaları önceki adrese bağlıdır. Bu siparişlerin sonucunu Sepetim’de mevcut sipariş üzerinden kontrol et.

Geçici bağlantıyı kapatmak için:

    npm run sandbox:stop

Çalışma kaydı ve günlükler Git’e eklenmeyen `backend/.sandbox-runtime/` dizininde tutulur. Böylece `npm ci` sonrasında da geçici bağlantı durdurulabilir. Bu komut yalnız runtime.json içindeki, komut satırı ve çalışma klasörü doğrulanan callback/tünel süreçlerini durdurur. Backend veya frontend'i durdurmaz. Yerel anahtarları korur; aynı geçici callback adresini temizler. Sonrasında backend yeniden başlatılmalıdır.

## Test ödeme

Frontend'i yenile, müşteri hesabıyla adres seç ve ürün ekle. Sepet toplamının altındaki Ödemeye geç sipariş özetini açar. Yapılandırma hazır değilse yeni sipariş/stok rezervasyonu başlatılmaz.

İyzico test ödeme sayfasına git düğmesi, barındırılan sandbox sayfasına yönlendirir. Örnek test kartı 5528790000000008, SKT 12/2030, CVV 123; SMS testi sorulursa 123456. Gerçek kart bilgisi kullanılmaz. Kart alanları Sepetim backend'ine gelmez.

Ödeme dönüşünde URL yalnız paymentOrderId UUID'si taşır, token taşımaz. Giriş kapısının ardından bu ipucu URL'den temizlenir ve sahibine ait sipariş sunucudan doğrulanır. Geçersiz/başkasına ait UUID, yerel bir işlem yoksa sepeti kilitlemez.

## API ve doğrulama

| Yol | Amaç |
| --- | --- |
| GET /payments/config | Müşteri için yalnız configured/message; anahtarlar gösterilmez. |
| POST /orders/:id/iyzico-checkout | Boş gövde ve UUID v4 Idempotency-Key ile tek provider oturumu. |
| GET /orders/:id/iyzico-checkout | Sahip olunan oturumun mevcut durumu. |
| POST /orders/:id/iyzico-checkout/verify | Boş gövdeyle sonucu sağlayıcıdan sorgular. |
| POST /payments/iyzico/callback/:id | Cookie gerektirmeyen, saklı token ile eşleşen sağlayıcı dönüşü. Yalnız bu POST CSRF istisnasıdır. |

IYZWSv2 istekleri exact JSON gövdesi/path/randomKey üzerinden HMAC-SHA256 ile imzalanır. Initialize ve retrieve yanıt imzaları timing-safe karşılaştırılır. Token, conversationId, basketId, TRY ve iki tutar sipariş snapshot'ıyla eşleşmelidir. SUCCESS + fraudStatus 1 siparişi PAID yapar. Tam, imzalı FAILURE veya kesin fraud reddi PAYMENT_FAILED yapar ve stok tek transaction'da bir kez iade edilir. İncelemedeki, eksik, imzasız, hatalı veya ulaşılmayan yanıtlar ödeme başarısızlığının kanıtı sayılmaz; sipariş beklemede kalır.

İyzico başlatma çağrısı idempotent değildir. Önce tekil sipariş oturumu kalıcı olarak claim edilir, sonra dış çağrı yapılır. READY aynı sayfayı açar; INITIALIZING/UNKNOWN yeni bir dış başlatma yapmaz. Sunucu başlatma sırasında kapanır veya token kaybolursa otomatik yeni oturum oluşturulmaz; sandbox panelinden uzlaştırma gerekir. Süre aşımı da otomatik stok iadesi oluşturmaz. Callback ve manuel verify aynı transaction kilitleriyle tek sonucu kaydeder.

Payment.method SIMULATION veya IYZICO_SANDBOX ayrımını korur. Sağlayıcının paymentId değeri özel kayıtta saklanır. Sipariş/ödeme/callback sonuçları no-store kullanır; key, token ve ham sağlayıcı gövdesi loglanmaz.

## Doğrulama kapsamı

Unit testler HMAC/yanıt imzası, unsafe redirect, zaman aşımı, gövde sınırı ve config korumalarını test eder. E2E testleri sahte sağlayıcıyla transaction/sahiplik/idempotency/callback/rollback davranışını doğrular. Callback aracı 16 localhost HTTP testine sahiptir. Yerel anahtarlarla gerçek sandbox initialize çağrısı ve yanıt imzası ayrıca doğrulanmıştır; yapay veriler yalnız sepetim_test üzerinde oluşturulup temizlenmiştir. Tam test kartı ödeme/dönüş akışı kullanıcının tarayıcısında başarıyla doğrulandı: iyzico test sayfasından uygulamaya dönüldü, sipariş PAID, checkout COMPLETED ve ödeme yöntemi IYZICO_SANDBOX olarak veritabanında doğrulandı. Gerçek para hareketi olmadı.

## Resmî kaynaklar

- https://docs.iyzico.com/odeme-metotlari/odeme-formu/cf-entegrasyonu/cf-baslatma
- https://docs.iyzico.com/odeme-metotlari/odeme-formu/cf-entegrasyonu/cf-sorgulama
- https://docs.iyzico.com/ek-servisler/imza-yanitinin-dogrulanmasi
- https://docs.iyzico.com/ek-bilgiler/test-kartlari
- https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/
