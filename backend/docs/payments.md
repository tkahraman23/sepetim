# Ödemeler

Güncel akış [iyzico Sandbox](iyzico-sandbox.md) entegrasyonudur. Aşağıdaki simülasyon eski geliştirme yöntemidir; varsayılan kapalıdır. Eski ödeme kayıtları korunur.

# Eski demo ödeme

Bu uygulama ödeme simülasyonu kullanır. Harici ödeme sağlayıcısına bağlanmaz, para tahsil etmez ve kart numarası/CVV istemez. Ekrandaki test kartı sabit örnektir.

## Akış

1. Müşteri sepet toplamının altındaki **Ödemeye geç** düğmesiyle ödeme ekranını açar.
2. Sipariş oluşturulur; güncel fiyatlarla hesaplanan kesin tutar ve adres özeti gösterilir. Stok bu aşamada ayrılmıştır.
3. Müşteri başarılı ödeme veya banka reddi senaryosunu seçip **Demo ödemeyi tamamla** ile sonucu oluşturur.
4. Başarıda sipariş PAID, reddedilmede PAYMENT_FAILED olur. Red durumunda stok tek seferde iade edilir. Sonuç sipariş geçmişinde görünür.
5. Ödeme ekranı kapanırsa ödeme bekleyen mevcut sipariş geçmişten devam ettirilebilir. Otomatik süre aşımı bu aşamada yoktur.

## API

POST /orders/:id/payment-simulation müşteri oturumu, UUID sipariş kimliği ve Idempotency-Key: UUID v4 başlığı gerektirir. Gövde yalnız {outcome:"APPROVED"} veya {outcome:"DECLINED"} olabilir. Kart, tutar, kullanıcı ve durum alanları kabul edilmez.

Her iki simülasyon sonucu da HTTP 200 ile tam sipariş DTO'sunu döndürür. Yeni payment alanı ödeme öncesinde null, sonrasında şu public özettir:

- id: ödeme UUID'si
- status: SUCCEEDED veya FAILED
- method: SIMULATION
- amount ve currency: siparişin kayıtlı tutarı ve TRY
- processedAt: ISO zaman damgası

Bir sipariş için yalnız bir ödeme sonucu kaydedilebilir. Aynı key ve outcome eski sonucu döndürür; başka key/sonuç 409 döndürür. İstemci terminal sonucu GET /orders/:id ile doğrulayabilir. Başarısız sipariş tekrar ödenmez; yeni sipariş oluşturulur.

## Tutarlılık

Kullanıcı ve sipariş satırları transaction içinde kilitlenir. Başarılı ödemede stok tekrar düşmez. Başarısız ödemede ürünler kimlik sırasıyla kilitlenir; mevcut ürün FK'si üzerinden miktarlar geri eklenir. Pasif ürünler de iade edilir; silinmiş ürüne ait snapshot kimliği yeni bir ürüne stok eklemek için kullanılmaz.

Ödeme kaydı, sipariş durumu ve bütün stok iadeleri aynı transaction'dadır. Stok tamsayı sınırını aşacaksa 409 ile tüm değişiklikler geri alınır, sipariş ödeme beklemeye devam eder. Belirsiz ağ yanıtında istemci aynı key/outcome ile tekrar dener. İstek kaydı hesap bazında yalnız orderId/key/outcome tutar; kart veya adres metni saklanmaz.

## Kontroller

npm run test:e2e; ödeme yetkileri, snapshot tutarı, tek ödeme/tek iade, eşzamanlı karşıt sonuçlar, taşma sonrası tam rollback ve güvenli tekrar denemeleri test eder. Testler yalnız sepetim_test veritabanında çalışır.
