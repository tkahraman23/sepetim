# Sipariş oluşturma ve stok

Müşteri seçilen adresi ve ürün/adet listesini gönderir. Backend adres sahipliğini, ürün aktifliğini ve stokları doğrular; güncel veritabanı fiyatlarıyla tutarı hesaplar. Sipariş, adres/ürün/fiyat snapshot'ları ve stok düşümü tek transaction içinde kaydedilir. Herhangi bir hata tüm değişiklikleri geri alır.

## API

Frontend bu yolları /api önekiyle çağırır. Tüm yollar müşteri oturumu gerektirir; admin için 403 döner. Yanıtlar Cache-Control: no-store kullanır.

| İstek | Davranış |
| --- | --- |
| POST /orders | Idempotency-Key: <UUID v4> ve {addressId,items:[{productId,quantity}]} ile sipariş oluşturur; 201. |
| GET /orders | Yalnız oturum sahibinin siparişleri, yeniden eskiye. |
| GET /orders/:id | Yalnız oturum sahibinin UUID ile belirtilen siparişi; eksik/başkasına ait sipariş 404. |

İstekte fiyat, toplam, kullanıcı kimliği veya durum kabul edilmez. 1–100 tekil ürün, pozitif int32 ürün/adres kimliği ve adet gerekir. Tutarlar para hassasiyetini koruyan ondalık string olarak döner; hesaplama BigInt kuruş ile yapılır.

Aynı kullanıcı + aynı anahtar + aynı içerik eski siparişi döndürür; stok yeniden düşmez. Ürünlerin istek sırası ve UUID anahtarındaki harf büyüklüğü sonucu değiştirmez. Aynı anahtarla farklı içerik 409 döndürür. Bağlantı hatasında istemci aynı anahtar ve aynı donmuş gövdeyle tekrar denemelidir.

Kullanıcı satırı kilidi aynı hesap için tekrarları ve adres değişikliklerini sıralar. Ürün satırları kimlik sırasıyla kilitlenir. Stok koşullu olarak azaltılır; eşzamanlı son ürün siparişlerinden yalnız biri başarılı olur. Sipariş sonrası adres veya ürünün düzenlenmesi/silinmesi geçmişteki snapshot'ı değiştirmez.

## Bu aşamanın durumu

Yeni sipariş PENDING_PAYMENT / **Ödeme bekliyor** durumundadır. Stok sipariş oluşturulunca düşer. [İyzico Sandbox](iyzico-sandbox.md) başarılı olursa PAID, reddedilirse PAYMENT_FAILED durumuna geçer ve stok tek seferlik iade edilir. Harici tahsilat ve otomatik süre aşımı yoktur. Admin'deki örnek satış raporları gerçek sipariş kayıtlarından bağımsız kalır.

## Kontrol

npm run test:e2e yalnız sepetim_test üzerinde çalışır. Sipariş testleri adres sahipliği, güncel fiyat, kesin kuruş hesabı, başarısız işlemin atomikliği, snapshot'lar, idempotency ve eşzamanlı stok yarışlarını kapsar. Şema eklemesi mevcut hesap/ürün/adresleri değiştirmez; migration geliştirme ve test veritabanlarına uygulanmalıdır.
