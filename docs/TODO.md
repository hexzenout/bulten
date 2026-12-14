# TODO

## Tamamlananlar
1. Oran Terminali altında ayrı POLYMARKET alanı açıldı.
2. Mevcut Oran Terminali düzeni bozulmadan #odds içinde ayrı panel yaklaşımı uygulandı.
3. Polymarket kayıtlarının normal oran kıyaslama listelerine karışması engellendi.
4. sw.js değiştirilmedi.
5. Oran Terminali ana fırsatlar ekranının altına POLYMARKET kısa özet/dock alanı eklendi.
6. V544 ile Oran Terminali kategori/dropdown UX düzeltildi.
7. V544 ile futbol ve basketbol market listeleri gerçekçi başlıklarla temizlendi.
8. V544 ile POLYMARKET en sağda koyu mavi marka butonu olarak konumlandırıldı.
9. V545 ile POLYMARKET BASKETBOL hemen sağına alındı, tek tıklama aktifleşmesi ve Marketler sekmesine özel Bahis Türü / Market görünümü düzeltildi.
10. V577 ile Veri Akışı Durumu bandı eklendi.
11. V577 ile Oran Karşılaştırma ve Fırsat Radarı canlı veri değildir ayrımıyla konsolide edildi.
12. V577 ile Kaynaklar sekmesi sade ana akışa çekildi; V574 snapshot hazırlık özeti Geliştirici Detayları içinde korundu.
13. V578 ile dry-run payload şeması, nested records desteği ve market alias eşleşme tablosu eklendi.
14. V1296 ile eksik `crypto.js` 404 yüklemesi, `live_scores.json` şema uyuşmazlığı, `#live`/`#rolling` route sızıntıları ve artık yedek dizinler temizlendi.

## Sıradaki İşler
1. **Oyuncu Bahisleri — Kalan Büroları Tek Tek Bağla (Sıradaki İlk Adım)**:
   - Gamdom (0) -> canlı oyuncu bahsi çekmeyi dene ve bağla.
   - MetaWin / Rainbet (0) -> canlı oyuncu bahsi çekmeyi dene ve bağla.
   - Holigan / Betsmove (0) -> canlı oyuncu bahsi çekmeyi dene ve bağla.
   - Turkbet / Betsat (0) -> canlı oyuncu bahsi çekmeyi dene ve bağla.
   - Tempobet (0) -> canlı oyuncu bahsi çekmeyi dene ve bağla.
2. **Market Kataloğu Tek Tek Kontrolü**:
   - Futbol ve Basketbol Market Kataloğu'ndaki tüm bahis türlerinin tek tek gerçek ve hatasız veri çektiğini doğrula, boş kalan veya hatalı eşleşen marketleri temizle.
3. **Sürekli Kalite & İzolasyon**:
   - Modül sızıntılarını (`#rolling`, `#crypto`, `#stream`, `#odds`, POLYMARKET) her güncellemede kontrol et.
   - `sw.js` dosyasına gereksiz dokunma.

## Son Tamamlananlar (14 Aralık 2026)
- Futbol (`/api/football-props`, 5 dk) ve Basketbol (`/api/nba-props`, 3 dk) Oyuncu Bahisleri tam otomatik canlı yenilemeye alındı (İddaa + 1xBet/Betandyou + Stake birebir barem kıyaslamalı, takım+saat eşleştirmeli, sanal/e-spor korumalı, sayfa yenilemede 0 sıçramasız).
- Polymarket kartlarında "Siteden Oyna" yerine doğrudan ilgili tercihe giden "Polymarket" linki eklendi, EVET/HAYIR cent fiyatları, 24s hacim/likidite eklendi ve canlı piyasa sayısı 80'e çıkarıldı.
- Oran Terminali derin denetimden geçirildi: İddaa voleybol/basketbol/futbol yanlış market karışıklıkları, İlk Yarı vs Maç Sonucu karışıklıkları, bitmiş maç kalıntıları, İddaa'nın düşük marjlı referans alınması ve AVCI BOT buton ışığı düzeltildi.
- Canlı fırsat taraması 10 sn, canlı oran akışı 15 sn hızına çekildi; özel koyu tema Maç Seç menüsü, ikili büro açılır butonları, 3-10+ büro için `+X Büro` desteği ve dışarı tıkla/kaydır otomatik kapanma eklendi.

## Dikkat Edilecekler
- sw.js dokunulmayacak; gerekirse ayrıca açıklanacak.
- CSS/JS temiz kalacak.
- Eski çalışan sistemler bozulmayacak.
- #rolling, #crypto, #stream ve #odds birbirine karışmayacak.
- Büyük kodu tek mesajda şişirme.
- Her görev ayrı kısa sohbet olarak yürütülecek.
