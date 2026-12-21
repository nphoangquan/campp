// Camp Plus orders that need a person (docs/payments.md).
//   node scripts/plus-orders.mjs                   lists orders waiting for a look
//   node scripts/plus-orders.mjs refund <number>   after YOU returned the money: takes the days back
//   node scripts/plus-orders.mjs credit <number>   the money is there: adds the days
// The running server does the rest within a minute or two. Uses MONGODB_URI from the environment or server/.env.
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
const require = createRequire(new URL('../package.json', import.meta.url));
require('dotenv').config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });
const mongoose = require('mongoose');

const [action, codeArg] = process.argv.slice(2);
const code = Number(codeArg);
if (action && (!['refund', 'credit'].includes(action) || !Number.isSafeInteger(code) || code <= 0)) {
  console.error('Usage: node scripts/plus-orders.mjs [refund|credit <order number>]');
  process.exit(1);
}
if (!process.env.MONGODB_URI) {
  console.error('MONGODB_URI is not set');
  process.exit(1);
}

await mongoose.connect(process.env.MONGODB_URI);
const orders = mongoose.connection.db.collection('plusorders');
if (!action) {
  const list = await orders.find({ status: 'review' }).sort({ createdAt: 1 }).toArray();
  if (!list.length) console.log('Nothing needs a look.');
  for (const o of list) {
    console.log(`${o.code}  ${o.provider}  ${o.amount} ${o.currency}  ${o.createdAt.toISOString()}  ${o.note ?? ''}`);
  }
} else {
  const now = new Date();
  // the server's sweep adds or takes back the days: the rules stay in one place (services/plusOrders.ts)
  const res =
    action === 'refund'
      ? await orders.updateOne(
          { code, status: { $in: ['paid', 'review'] } },
          { $set: { status: 'refunded', nextCheckAt: now, updatedAt: now } }
        )
      : await orders.updateOne(
          { code, status: { $in: ['review', 'cancelled', 'expired'] } },
          { $set: { status: 'paid', paidAt: now, nextCheckAt: now, updatedAt: now } }
        );
  console.log(
    res.matchedCount ? `Done: order ${code} is being updated` : `No order ${code} that can be changed this way`
  );
  if (!res.matchedCount) process.exitCode = 1;
}
await mongoose.disconnect();
