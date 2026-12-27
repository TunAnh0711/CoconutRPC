// Gửi lại thẻ của mọi người trước khi Discord tự gỡ sau 20 phút.
import { coconut } from '../app.js';

export default () => coconut().presence.tick(20_000); // hàm hẹn giờ chỉ được chạy 30 giây

export const config = { schedule: '*/5 * * * *' };
