# Server Tests

Thư mục này chứa toàn bộ test dùng `Jest` cho backend `server/`.

Phân chia:

- `setup/`: file khởi tạo môi trường test
- `helpers/`: helper dùng lại cho test
- `unit/`: unit test cho validator, permission, utils
- `integration/`: integration test theo từng module nghiệp vụ

## Integration test cần MongoDB

`integration/permissions/*` ghi dữ liệu thật vào MongoDB nên cần MongoDB chạy ở `MONGODB_URI`
(mặc định `mongodb://127.0.0.1:27017/campp-test`, đặt trong `setup/jest.setup.ts`).

- Mỗi Jest worker dùng database riêng `campp-test-w<n>`, bị xoá khi bắt đầu và kết thúc mỗi file,
  nên các file chạy song song không đè dữ liệu của nhau.
- `helpers/world.ts` từ chối chạy nếu tên database không chứa "test", để không xoá nhầm dữ liệu thật.
- Dữ liệu dựng sẵn (`buildWorld`): owner, admin, moderator, member, hai người làm mục tiêu và một
  người ngoài server; role mặc định; kênh `#general` và `#secret`; token ký sẵn cho từng người.
- Driver MongoDB nạp `os` bằng `import()` động, thứ Jest (CommonJS) không chạy được, nên helper
  truyền `runtimeAdapters: { os }` khi kết nối. Chỉ dùng trong test, app kết nối bình thường.
