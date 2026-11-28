# Admin katalog ve stok yönetimi

Yönetici hesabı ürün, kategori, görsel ve stok girişlerini stok yönetimi ekranından düzenler. Müşteri ve anonim istekler bu API'lere erişemez. Yönetici rolü ve aktiflik her yazma işleminde kullanıcı satırı kilitlenerek yeniden doğrulanır.

## Ürünler ve kategoriler

- Yeni ürün adı, bağlantı adı, kategori, satış fiyatı, isteğe bağlı alış fiyatı/açıklaması ve aktifliğiyle kaydedilir; ilk stok sıfırdır.
- Stok ayrı bir kayıtlı girişle eklenir. Ürün güncellemesi stok miktarını veya bağlantı adını değiştiremez; eşzamanlı bir siparişin stok düşümünü ezmez.
- Ürünü pasife almak müşteri kataloğundan kaldırır. Geçmiş siparişlerin ürün/adres/fiyat bilgileri korunur.
- Kategori eklenebilir ve adı düzenlenebilir; bağlantı adı korunur. Ürün içeren kategori silinmez, önce ürünler başka kategoriye taşınır.

## Stok girişleri

POST /admin/products/:id/stock-receipts istekleri UUID v4 Idempotency-Key ile gönderilir. Gövde quantity, unitCost ve isteğe bağlı supplier/note alanlarından oluşur. Pozitif tam sayı adet ve en fazla iki ondalıklı parasal string gerekir.

Kayıt; ürün adı/bağlantı adı, yönetici adı, adet, birim/toplam maliyet, önceki/sonraki stok, tedarikçi, not ve tarihi saklar. Aynı yönetici/anahtar/içerik eski kaydı döndürür; stok tekrar eklenmez. Anahtarın farklı ürün veya içerikle kullanılması 409 döndürür. İstek başarısı belirsizken arayüz aynı gövde ve anahtarı koruyarak tekrar dener.

Kullanıcı, ardından ürün satırı transaction içinde kilitlenir. Stok artışı, güncel alış fiyatının güncellenmesi ve giriş kaydı tek işlemdir. Tamsayı sınırı aşılırsa hiçbiri kaydedilmez. Sipariş oluşturma da aynı ürün kilidini kullandığından eşzamanlı alış/satış stok miktarını bozmaz.

Ürünün güncel alış fiyatı, son stok girişinin birim alış fiyatına güncellenir. Eski giriş kayıtları değişmez. Yeni sipariş kalemleri sipariş anındaki alış maliyetini özel unitCost alanına alır. Önceden bilinmeyen maliyetler null kalır; geçmişe tahmini maliyet yazılmaz. Bu alan müşteri ürün/sipariş API'sinde görünmez.

Son 100 gerçek stok girişi tüm ürünler veya tek ürün için görüntülenir. Önceki örnek rapor ve örnek alım geçmişi açık demo etiketleriyle ayrı kalır; gerçek kâr/satış raporu sonraki aşamadır.

## Görseller

PNG/JPEG/WebP dosyaları en fazla 5 MiB olabilir. Sunucu dosyayı çözüp WebP'ye dönüştürür; özgün dosya adı sunucu yolu olarak kullanılmaz. Ürün görselleri backend/uploads/products klasöründe kalır ve Git'e eklenmez. Değiştirilen veya üründen kaldırılan eski dosyalar, mevcut okuma bağlantılarını bozmamak için korunur; sahipsiz medya temizliği ayrı bir bakım işlemidir. Müşteri görsel URL'si /api/media/products/<UUID>.webp şeklindedir; Vite'nin mevcut /api proxy'si backend /media/products yoluna iletir. Üretim sunumu da aynı API proxy düzenini korumalıdır.

## API

| Yol | İşlem |
| --- | --- |
| GET /admin/products | Aktif/pasif bütün ürünler ve özel maliyet/stok alanları |
| POST /admin/products | Sıfır stoklu ürün oluşturma |
| PATCH /admin/products/:id | Yalnız gönderilen ürün bilgilerini güncelleme |
| PATCH /admin/products/:id/purchase-price | Önceki alış fiyatı API'si, uyumluluk için korunur |
| GET/POST /admin/categories | Kategori listeleme/ekleme |
| PATCH/DELETE /admin/categories/:id | Adını düzenleme veya boş kategoriyi silme |
| GET /admin/stock-receipts?productId=... | Son 100 gerçek giriş, isteğe bağlı ürün filtresi |
| POST /admin/products/:id/stock-receipts | Tek seferlik atomik stok girişi |
| POST/DELETE /admin/products/:id/image | Ürün görseli yükleme/kaldırma |
| GET /media/products/:filename | Yalnız oluşturulmuş güvenli WebP dosyalarını sunma |

Bütün özel yönetim yanıtları no-store kullanır; CSRF koruması yazma isteklerinde etkindir. Maliyetler, stok girişleri ve yönetici alanları müşteri API'sine eklenmez.
