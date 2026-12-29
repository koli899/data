// The Tidewater sample the way it would be built for MongoDB: an order holds its own lines and address, instead of
// spreading them over tables. All of it is made up. Runs in mongosh, against an empty database.
//   mongosh "mongodb://localhost/tidewater" seed.js

// The same numbers every time, so tests can rely on them.
let state = 20260115;
const random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const between = (low, high) => low + Math.floor(random() * (high - low + 1));
const pick = (list) => list[Math.floor(random() * list.length)];
/** A few different ones. mongosh is slow at calling functions, so this shouldn't shuffle the whole list. */
const some = (list, count) => {
  const from = Math.floor(random() * list.length), step = [1, 7, 11, 13, 17][Math.floor(random() * 5)], out = [];
  for (let i = 0; i < count; i++) { const item = list[(from + i * step) % list.length]; if (!out.includes(item)) out.push(item); }
  return out;
};
const chance = (share) => random() < share;
const money = (cents) => NumberDecimal((cents / 100).toFixed(2));
const DAY = 86400000, NOW = Date.UTC(2026, 0, 15), START = NOW - 730 * DAY;
const when = (from = START, to = NOW) => new Date(Math.floor((from + random() * (to - from)) / 1000) * 1000);
let serial = 0;
/** An id that says when it was made, as MongoDB's own do. */
const idAt = (date) => ObjectId(Math.floor(date.getTime() / 1000).toString(16).padStart(8, "0") + "7e1d3a0b57" + (++serial).toString(16).padStart(6, "0"));
const fill = (name, docs) => { for (let i = 0; i < docs.length; i += 5000) db.getCollection(name).insertMany(docs.slice(i, i + 5000), { ordered: false }); };

const CITIES = [["Hamburg", "DE", 9.99, 53.55], ["Rotterdam", "NL", 4.48, 51.92], ["Antwerp", "BE", 4.4, 51.22], ["Porto", "PT", -8.61, 41.15], ["Gothenburg", "SE", 11.97, 57.71], ["Bristol", "GB", -2.59, 51.45], ["Trieste", "IT", 13.77, 45.65]];
const FIRST = ["Mara", "Jonas", "Aiko", "Tomas", "Leila", "Oskar", "Noor", "Pavel", "Ines", "Ravi", "Greta", "Samir", "Yuki", "Elena", "Bram", "Zofia"];
const LAST = ["Lindqvist", "Okafor", "Moreau", "Tanaka", "Silva", "Novak", "Haddad", "Berg", "Costa", "Fischer", "Iyer", "Janssen"];
const address = () => {
  const [city, country, lng, lat] = pick(CITIES);
  return { street: `${pick(["Harbour", "Mill", "Station", "Orchard", "Quay", "Market"])} ${pick(["Street", "Lane", "Road"])} ${between(1, 180)}`, city, postcode: String(between(10000, 99999)), country, location: { type: "Point", coordinates: [lng + (random() - 0.5) / 10, lat + (random() - 0.5) / 10] } };
};

db.createCollection("accounts", { validator: { $jsonSchema: {
  bsonType: "object", title: "Account", required: ["name", "kind", "email", "created_at"],
  properties: {
    name: { bsonType: "string", minLength: 1, description: "Trading name, as it appears on invoices" },
    kind: { enum: ["cafe", "restaurant", "grocer", "wholesaler"], bsonType: "string" },
    email: { bsonType: "string", pattern: "^[^@ ]+@[^@ ]+$" },
    credit_limit: { bsonType: ["decimal", "null"], description: "In euros. Missing means the account pays in advance" },
    created_at: { bsonType: "date" },
  },
} } });
const accounts = [];
for (let i = 0; i < 400; i++) {
  const created_at = when(START, NOW - 60 * DAY), kind = pick(["cafe", "cafe", "restaurant", "grocer", "wholesaler"]);
  const name = `${pick(["Anchor", "Beacon", "Copper", "Driftwood", "Ember", "Foxglove", "Gull", "Hollow", "Juniper", "Kelp", "Lantern", "Marram"])} ${pick(["& Sons", "Kitchen", "House", "Roasters", "Provisions", "Corner", "Works"])} ${i + 1}`;
  const account = { _id: idAt(created_at), name, kind, email: `orders+${i + 1}@example.com`, addresses: Array.from({ length: between(1, 3) }, (_, n) => ({ label: ["billing", "delivery", "warehouse"][n], ...address() })) };
  if (i > 40 && chance(0.12)) account.parent_account_id = accounts[between(0, 40)]._id;
  if (chance(0.6)) account.credit_limit = money(between(5, 200) * 10000);
  account.tags = some(["wholesale", "seasonal", "priority", "organic", "export"], between(0, 3));
  if (chance(0.7)) account.contact = { phone: `+49 40 555 ${between(1000, 9999)}`, ...(chance(0.5) ? { vat_number: `DE${between(100000000, 999999999)}` } : {}) };
  accounts.push({ ...account, created_at });
}
fill("accounts", accounts);
db.accounts.createIndex({ email: 1 }, { unique: true });
db.accounts.createIndex({ parent_account_id: 1 }, { sparse: true });
db.accounts.createIndex({ "addresses.location": "2dsphere" });

const users = [];
for (let i = 0; i < 650; i++) {
  const created_at = when(START, NOW - 30 * DAY), first = pick(FIRST), last = pick(LAST);
  users.push({
    _id: idAt(created_at), email: `${first}.${last}.${i + 1}@example.com`.toLowerCase(), name: { first, last }, role: pick(["buyer", "buyer", "buyer", "manager", "owner"]),
    // One person can buy for several accounts, so the references are a list.
    account_ids: some(accounts, chance(0.8) ? 1 : between(2, 4)).map((a) => a._id),
    settings: { theme: pick(["light", "dark", "system"]), locale: pick(["de-DE", "nl-NL", "en-GB", "pt-PT"]), newsletter: chance(0.4) }, created_at,
    ...(chance(0.85) ? { last_seen_at: when(NOW - 90 * DAY, NOW) } : {}),
  });
}
fill("users", users);
db.users.createIndex({ email: 1 }, { unique: true });
db.users.createIndex({ account_ids: 1 });

const producers = ["Finca El Mirador", "Kaffa Hills", "Lighthouse Mill", "Sierra Verde", "Old Quay Dairy", "North Orchard", "Blue Fjord", "Casa Olivar", "Terra Alta", "Salt & Stone", "Willow Farm", "Monte Claro"].map((name) => {
  const [region, country] = pick([["Huila", "CO"], ["Kaffa", "ET"], ["Algarve", "PT"], ["Puglia", "IT"], ["Skåne", "SE"], ["Andalusia", "ES"]]);
  return { _id: name.toLowerCase().replace(/[^a-z]+/g, "-"), name, region, country, certifications: some(["organic", "fairtrade", "rainforest", "b-corp"], between(0, 3)), since: between(1950, 2020) };
});
fill("producers", producers);

const KINDS = { coffee: ["Espresso", "Filter Roast", "Decaf"], tea: ["Green Tea", "Earl Grey", "Rooibos"], pantry: ["Olive Oil", "Sea Salt", "Honey"], dairy: ["Oat Drink", "Butter"] };
const products = [];
for (let i = 0; i < 180; i++) {
  const category = pick(Object.keys(KINDS)), producer = pick(producers), created_at = when(START, START + 300 * DAY);
  const product = { _id: idAt(created_at), sku: `TW-${String(i + 1).padStart(4, "0")}`, name: `${producer.name.split(" ")[0]} ${pick(KINDS[category])} ${pick(["No. 1", "No. 2", "Reserve", "Classic", "Harvest"])}`, category, producer_id: producer._id };
  if (chance(0.75)) product.description = `${pick(["Bright", "Round", "Deep", "Clean"])} and ${pick(["floral", "nutty", "mellow", "crisp"])}, from ${producer.region}.${producer.name.startsWith("Lighthouse") ? " Milled beside the lighthouse." : ""}`;
  product.price = money(between(300, 4800));
  product.weight_g = pick([250, 500, 1000]);
  // Every category has its own attributes: the reason to keep products as documents.
  product.attributes = category === "coffee" ? { roast: pick(["light", "medium", "dark"]), altitude_m: between(900, 2100) } : category === "tea" ? { caffeine_mg: between(0, 60) } : category === "dairy" ? { keeps_days: between(7, 180), chilled: chance(0.7) } : {};
  product.stock = ["HAM", "RTM", "OPO"].slice(0, between(1, 3)).map((warehouse) => ({ warehouse, quantity: between(0, 400) }));
  product.published = chance(0.9);
  products.push({ ...product, created_at });
}
fill("products", products);
db.products.createIndex({ sku: 1 }, { unique: true });
db.products.createIndex({ category: 1, price: 1 }, { partialFilterExpression: { published: true }, name: "published_by_category" });
db.products.createIndex({ name: "text", description: "text" }, { name: "search", weights: { name: 5, description: 1 } });

db.createCollection("orders", { validationAction: "error", validator: { $jsonSchema: {
  bsonType: "object", required: ["number", "account_id", "status", "placed_at", "items", "total"],
  properties: {
    number: { bsonType: "int", minimum: 1 },
    account_id: { bsonType: "objectId" },
    status: { bsonType: "string", enum: ["pending", "paid", "packed", "shipped", "delivered", "cancelled"] },
    placed_at: { bsonType: "date" },
    items: { bsonType: "array", minItems: 1, items: { bsonType: "object", required: ["product_id", "quantity", "unit_price"], properties: { product_id: { bsonType: "objectId" }, quantity: { bsonType: "int", minimum: 1 }, unit_price: { bsonType: "decimal" } } } },
    total: { bsonType: "decimal", description: "Sum of the lines and shipping, in the currency of the order" },
    gift_message: { bsonType: "string", maxLength: 200, description: "Printed on the card" },
  },
} } });
const orders = [], shipments = [];
for (let i = 0; i < 8000; i++) {
  const placed_at = when(START + 100 * DAY), age = (NOW - placed_at.getTime()) / DAY;
  const status = chance(0.05) ? "cancelled" : age > 14 ? "delivered" : pick(["pending", "paid", "packed", "shipped", "delivered"]);
  let cents = 0;
  const items = some(products, between(1, 5)).map((p) => {
    const quantity = between(1, 24), price = Math.round(Number(p.price.toString()) * 100);
    cents += quantity * price;
    return { product_id: p._id, name: p.name, quantity: NumberInt(quantity), unit_price: p.price };
  });
  const shipping = pick([0, 490, 990]), account = pick(accounts);
  const order = { _id: idAt(placed_at), number: NumberInt(10001 + i), account_id: account._id };
  if (chance(0.92)) order.placed_by = pick(users)._id;
  Object.assign(order, { status, placed_at, currency: pick(["EUR", "EUR", "EUR", "GBP", "SEK"]), items, shipping: money(shipping), total: money(cents + shipping), ship_to: address() });
  if (!["pending", "cancelled"].includes(status)) order.payment = { method: pick(["invoice", "card", "transfer"]), paid_at: new Date(placed_at.getTime() + between(1, 72) * 3600000), reference: `PAY-${between(100000, 999999)}` };
  if (chance(0.03)) order.notes = pick(["Leave at the back door.", "Call on arrival.", "Combine with the next delivery."]);
  orders.push(order);
  if (!["shipped", "delivered"].includes(status)) continue;
  const left = placed_at.getTime() + between(24, 72) * 3600000, steps = ["collected", "in transit", "out for delivery", "delivered"].slice(0, status === "delivered" ? 4 : between(1, 3));
  shipments.push({ order_id: order._id, carrier: pick(["Nordfracht", "Blue Van", "Parcelwise"]), tracking: `NF${between(10000000, 99999999)}`, events: steps.map((step, n) => ({ at: new Date(left + n * between(4, 20) * 3600000), status: step, place: pick(CITIES)[0] })) });
}
fill("orders", orders);
db.orders.createIndex({ number: 1 }, { unique: true });
db.orders.createIndex({ account_id: 1, placed_at: -1 });
db.orders.createIndex({ placed_at: -1 });
db.orders.createIndex({ status: 1 }, { partialFilterExpression: { status: { $in: ["pending", "paid", "packed"] } }, name: "open_by_status" });
fill("shipments", shipments);
db.shipments.createIndex({ order_id: 1 }, { unique: true });

fill("reviews", Array.from({ length: 1500 }, () => {
  const created_at = when(), review = { _id: idAt(created_at), product_id: pick(products)._id, user_id: pick(users)._id, rating: NumberInt(pick([2, 3, 4, 4, 5, 5, 5])) };
  if (chance(0.7)) review.body = `${pick(["Lovely", "Decent", "Surprising", "Reliable"])} ${pick(["balance", "aroma", "value", "texture"])}.`;
  return { ...review, created_at };
}));
db.reviews.createIndex({ product_id: 1, created_at: -1 });

// MongoDB removes these by itself, an hour after they were last used.
fill("sessions", Array.from({ length: 40 }, () => ({ _id: UUID(), user_id: pick(users)._id, last_used_at: new Date(Date.now() + 365 * DAY) })));
db.sessions.createIndex({ last_used_at: 1 }, { expireAfterSeconds: 3600 });

fill("page_events", Array.from({ length: 50000 }, () => {
  const event = { at: when(NOW - 60 * DAY), path: pick(["/", "/products", "/products", "/cart", "/checkout", "/account", "/orders"]), duration_ms: Math.round(random() * random() * 90000) / 10 };
  if (chance(0.55)) event.user_id = pick(users)._id;
  if (chance(0.4)) event.referrer = pick(["https://search.example", "https://news.example", "newsletter"]);
  return event;
}));
db.page_events.createIndex({ at: 1 });

db.createCollection("temperatures", { timeseries: { timeField: "at", metaField: "sensor", granularity: "hours" } });
const readings = [];
for (const warehouse of ["HAM", "RTM", "OPO"]) for (let hour = 0; hour < 24 * 60; hour++) readings.push({ at: new Date(NOW - hour * 3600000), sensor: { warehouse, zone: "cold" }, celsius: Math.round((4 + Math.sin(hour / 4) + random()) * 10) / 10 });
fill("temperatures", readings);

// Settings kept under names of their own, and one under a number.
db.settings.insertMany([{ _id: "currency", value: "EUR" }, { _id: "vat", value: { DE: 0.19, NL: 0.21 } }, { _id: "free_shipping_from", value: 150 }, { _id: 2026, value: "Budget year" }]);
db.createCollection("archive");

db.createView("daily_revenue", "orders", [
  { $match: { status: { $ne: "cancelled" } } },
  { $group: { _id: { $dateTrunc: { date: "$placed_at", unit: "day" } }, orders: { $sum: 1 }, revenue: { $sum: "$total" } } },
  { $sort: { _id: 1 } },
]);
db.createView("open_orders", "orders", [
  { $match: { status: { $in: ["pending", "paid", "packed"] } } },
  { $lookup: { from: "accounts", localField: "account_id", foreignField: "_id", as: "account" } },
  { $set: { account: { $first: "$account.name" } } },
  { $project: { number: 1, account: 1, status: 1, placed_at: 1, total: 1 } },
]);
