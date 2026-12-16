# Du lieu minh hoa TP. Ho Chi Minh

Bo du lieu `hcm-seminar-2026-v1` bo sung vao database local hien co, khong xoa
POI, tai khoan, tour hoac phien ban offline cu. Ten khu vuc va tai khoan hien thi khong co tien to.
Nhat ky va phien ban cu van giu thong tin tai thoi diem tao.

## Noi dung

- 4 khu vuc: Dai lo di san Sai Gon; Bao tang va khong gian xanh;
  Van hoa Cho Lon; Hai bo song Sai Gon.
- 16 POI, moi POI co noi dung va thuyet minh Viet/Anh.
- 32 MP3 TTS that, checksum SHA-256, anh dai dien va QR rieng.
- 8 tour: moi khu vuc mot tuyen day du da phat hanh va mot tuyen ngan ban nhap.
- 4 bo offline hien tai, moi bo co ZIP chung + EN + VI; moi khu vuc giu ban cu trong lich su.
  Hai khu vuc dau da phat hanh; hai khu vuc sau san sang de minh hoa nut Phat hanh.
- 3 vai tro han che quyen, 6 tai khoan gia lap: 4 cho kich hoat, 2 vo hieu hoa.
  Email dung example.invalid, khong gui thu; khong tao mat khau dang nhap chung.
- 496 su kien gia lap (luot nghe, quet QR, tai goi), 12 thiet bi gia lap da offline
  va so lieu mat do theo gio. Day KHONG PHAI du lieu khach du lich that.
- Nhat ky, lich su POI va tac vu audio phat sinh tu cac thao tac tao du lieu.
- Tieng Phap va tieng Nhat duoc them o trang thai tat de minh hoa cau hinh ngon ngu.

Khong chen gia sessions, OTP, auth assurance, permission IDs, settings hay cache.
Nhung bang nay phai phat sinh theo hoat dong he thong, khong tang so luong tuy y.
Khong thay doi quyen cac tai khoan cu.

## Chu y khi bao cao

Dia diem dua tren cac dia danh co that. Toa do la diem tham chieu gan dung,
khong phai toa do khao sat cua cong vao. Noi dung la bai viet minh hoa phuc vu
minh hoa, khong bao gom cam ket gio mo cua, gia ve hoac lich su chi tiet can dan nguon.
Anh dai dien hien tai duoc nhap tu 18 duong dan do nguoi dung cung cap;
anh minh hoa ban dau van duoc giu trong lich su phien ban.
Kiem tra thong tin thuc te truoc khi dung san pham cho khach du lich.

Khong co audio/ban dich ES, ZH cho POI moi; chon EN hoac VI khi minh hoa.
Khong dong goi ban do PMTiles trong luong ZIP tung phan nay.

## Kich ban bao cao

1. Tai lai du lieu Admin, chon mot trong bon khu vuc TP. Ho Chi Minh ke tren.
2. Mo POI, xem thong tin, vi tri, anh minh hoa, QR va nghe EN/VI.
3. Mo lich su phien ban va nhat ky audio de giai thich luong sinh TTS.
4. Mo Tour: so sanh tuyen day du da phat hanh va tuyen ngan ban nhap.
5. Mo Goi offline: tai ZIP chung/EN/VI, doi chieu SHA-256.
6. O khu vuc Cho Lon hoac Hai bo song, minh hoa phat hanh ban san sang.
7. Xem tai khoan cho kich hoat, tai khoan vo hieu hoa va ba vai tro moi.
8. Xem thong ke, noi ro cac luot nghe/QR/thiet bi la du lieu gia lap.

## Chay lai va sao luu

Tu thu muc Backend:

```powershell
.\.venv\Scripts\python.exe scripts/seed_hcm_demo.py
.\.venv\Scripts\python.exe scripts/seed_hcm_demo.py --apply
```

Lenh dau chi hien ke hoach. Lenh `--apply` dung ID on dinh de tranh tao trung,
tao sao luu truoc khi ghi, sinh audio con thieu va kiem tra ZIP/checksum.
Can MySQL va ket noi Edge TTS. Script chi ghi media ben trong Backend.

Sao luu SQL nen va bao cao so luong truoc/sau nam trong
`.demo-data/hcm-seminar-2026-v1/`. Thu muc nay bi Git bo qua.
Sao luu chua hash tai khoan/session: giu private, khong dua vao slide/Git.
Chi restore SQL vao database rong rieng, khong chay de len database dang dung.
Media cu duoc giu nguyen; SQL backup khong thay the backup tep media.

Sau khi doi nhan, moi khu vuc co goi offline phien ban 2.
Hai goi dau da phat hanh; hai goi sau san sang. Goi phien ban 1
van duoc giu lam lich su. Su dung phien ban 2 khi tai du lieu.

## Du lieu lich su va luu tru

Da bo sung lich su gia lap tu 01/11/2026 den 16/12/2026 (46 ngay):
550 nhat ky, 183 tac vu audio hoan tat tham chieu MP3 san co, 1.468 su kien
nghe/QR va bang mat do theo gio. Ngay tao 16 dia diem mau duoc phan bo trong
khoang nay. Metadata `synthetic` va `source` danh dau ban ghi gia lap;
khong coi day la lich su su dung thuc te. Nhat ky that cu duoc giu nguyen.
Bao cao chi tiet nam tai `.demo-data/hcm-seminar-2026-v1/history-report.json`.

Them Ho Con Rua va Duong sach Nguyen Van Binh o trang thai da luu tru.
Bieu do trang thai dung hai gia tri API: `active` va `archived`;
khong co trang thai `unpublished`. Hien co 24 dang hoat dong va 2 da luu tru.

## Anh dai dien

18 anh da duoc luu vao kho media noi bo, khong phu thuoc hotlink khi hien thi.
Bang anh va nguon goc: `scripts/hcm_photo_sources.json`.
Manifest tep va checksum: `.demo-data/hcm-seminar-2026-v1/photos.json`.
Ca 4 khu vuc su dung anh dia diem dau tien lam anh bia.
Goi offline phien ban 3 chua anh moi; chon phien ban 3 khi tai.
Hai khu vuc dau da phat hanh, hai khu vuc sau san sang de phat hanh.
