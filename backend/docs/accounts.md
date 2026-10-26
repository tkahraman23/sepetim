# Kullanıcı ve yönetici hesapları

## Veri modeli

- `users`: ad, normalize edilmiş benzersiz e-posta, parola hash'i, `CUSTOMER / ADMIN` rolü ve aktiflik bilgisi.
- `auth_sessions`: kullanıcıya bağlı, 7 gün geçerli oturumlar. Rastgele oturum değerinin yalnız SHA-256 hash'i veritabanında tutulur.
- Bir kullanıcının birden fazla oturumu olabilir. Kullanıcı silinirse oturumları da silinir.

Parola scrypt ile hash'lenir. Her hesap farklı rastgele salt kullanır; düz parola saklanmaz. E-posta trim/NFC/küçük harf ile normalize edilir; parola trim edilmez. Kayıtta parola 15–128 karakter olmalıdır.

## API

| İstek | Davranış |
| --- | --- |
| `POST /auth/register` | `{name,email,password}` ile müşteri oluşturur ve oturum açar; 201. Rol/ek alan kabul etmez. |
| `POST /auth/login` | `{email,password}` ile müşteri veya admin girişi; 200. |
| `GET /auth/me` | Oturum sahibinin `id,name,email,role` bilgisi; oturum yoksa 401. |
| `POST /auth/logout` | Oturumu veritabanından siler, cookie'yi temizler; 204. Tekrar çağrılabilir. |
| `GET /admin/me` | Admin için 200, müşteri için 403, anonim istek için 401. |

Frontend istekleri Vite üzerinden `/api` önekiyle gönderir. Oturum cookie'si HttpOnly, SameSite=Lax ve Path=/ kullanır. Üretimde Secure ve __Host- öneki uygulanır. Frontend kimlik doğrulama token'ı saklamaz. Rol ve aktiflik her korunan istekte veritabanından okunur.

## Kendi hesaplarını oluşturma

1. Backend, frontend ve Docker açıkken tarayıcıda **Kayıt ol** ile müşteri hesabını oluştur.
2. Admin için başka bir e-posta seç ve WSL terminalinde çalıştır:

```bash
cd /home/tarik_kahraman/projects/sepetim/backend
npm run create:admin
```

Komut önce build alır; ad, e-posta, parola ve parola tekrarını sorar. Parola terminalde görünmez, komut argümanına veya dosyaya yazılmaz. Var olan hesabı admin'e dönüştürmez; e-posta zaten kullanılıyorsa durur.

3. Tarayıcıda çıkış yapıp admin e-postasıyla aynı **Giriş yap** formunu kullan. Rol etiketi **Yönetici** olur.

Müşteri ve admin ayrı ekranlar kullanır. Sepet müşteri hesabı bazında saklanır; başka hesaba taşınmaz. Müşteri adresleriyle sipariş oluşturabilir; sipariş ve stok davranışı için [sipariş belgesine](orders.md) bakın.

## Kontroller ve yapılandırma

```bash
npm run lint
npm test
npm run test:e2e
npm run build
```

E2E testleri yalnız `sepetim_test` veritabanında kullanıcı/oturum verisi temizler. Geliştirme kullanıcılarına dokunmaz.

Kayıt/giriş istekleri route başına IP için dakikada 20, e-posta+IP için dakikada 5 denemeyle sınırlanır. Sayaçlar bu yerel aşamada backend sürecinin belleğindedir.

Nest'in CSRF koruması main.ts ve auth e2e testlerinde aynı `configureApplication` fonksiyonuyla etkinleştirilir. Normal frontend isteklerinde ek CSRF header gerekmez. Tarayıcı dışı istemci örneği:

```bash
curl http://localhost:3000/auth/me
```

Geliştirmede localhost:5173 ve 127.0.0.1:5173 origin'leri tanımlıdır. Proxy başka bir public origin kullanıyorsa backend ortamına `APP_ORIGIN` (`scheme://host[:port]`) eklenebilir; pathname ve wildcard kullanılmaz. Üretim cookie'si HTTPS gerektirir.

Kaynaklar: [NestJS CSRF](https://docs.nestjs.com/security/csrf), [OWASP parola saklama](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).
