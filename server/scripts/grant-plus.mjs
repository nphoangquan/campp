// Gives (or takes back) Camp Plus by hand: for testing, gifts, or fixing a payment by hand.
//   node scripts/grant-plus.mjs <email or username> <days>     adds days (from today, or from the current end)
//   node scripts/grant-plus.mjs <email or username> 0          ends Plus now
// Uses MONGODB_URI from the environment or server/.env.
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
const require = createRequire(new URL('../package.json', import.meta.url));
require('dotenv').config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });
const mongoose = require('mongoose');

const [who, daysArg] = process.argv.slice(2);
const days = Number(daysArg);
if (!who || !Number.isInteger(days) || days < 0 || days > 3660) {
  console.error('Usage: node scripts/grant-plus.mjs <email or username> <days, 0 to end Plus>');
  process.exit(1);
}
if (!process.env.MONGODB_URI) {
  console.error('MONGODB_URI is not set');
  process.exit(1);
}

await mongoose.connect(process.env.MONGODB_URI);
const users = mongoose.connection.db.collection('users');
const user = await users.findOne({ $or: [{ email: who.toLowerCase() }, { username: who.toLowerCase() }] });
if (!user || user.deletedAt) {
  console.error(`No account found for ${who}`);
  await mongoose.disconnect();
  process.exit(1);
}
const now = Date.now();
const from = user.plusUntil && user.plusUntil.getTime() > now ? user.plusUntil.getTime() : now;
const plusUntil = new Date(days === 0 ? now : from + days * 86_400_000);
await users.updateOne({ _id: user._id }, { $set: { plusUntil } });
console.log(
  days === 0 ? `Plus ended for ${user.username}` : `${user.username} has Plus until ${plusUntil.toISOString()}`
);
await mongoose.disconnect();
