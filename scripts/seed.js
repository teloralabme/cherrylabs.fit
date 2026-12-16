// Adds sample products (only if there are none yet). Usage: npm run seed
const { db } = require('../src/db');

const count = db.prepare('SELECT COUNT(*) n FROM products').get().n;
if (count > 0) {
  console.log(`There are already ${count} products – nothing to do.`);
  process.exit(0);
}

const products = [
  ['Cherry Bomb', 'cherry-bomb', 'Our signature black-cherry rush', 'Deep black cherry with a sharp, clean finish. 160 mg natural caffeine, B-vitamins, zero crash.', 249, null, 500, 160, 'Black cherry', '#be123c', 120, 1],
  ['Cherry Zero', 'cherry-zero', 'All the cherry, zero sugar', 'Sugar-free version of our signature flavour, sweetened with sucralose. Only 8 kcal per can.', 249, null, 500, 160, 'Black cherry (sugar free)', '#7c3aed', 90, 2],
  ['Citrus Volt', 'citrus-volt', 'Lemon-lime electricity', 'Zesty lemon and lime with a hint of grapefruit. Crisp and refreshing.', 229, null, 500, 150, 'Lemon & lime', '#65a30d', 80, 3],
  ['Tropic Surge', 'tropic-surge', 'Mango, passionfruit & pineapple', 'A tropical holiday in a can. Smooth fruit flavour with full-strength energy.', 229, 269, 500, 150, 'Tropical', '#ea580c', 60, 4],
  ['Blue Frost', 'blue-frost', 'Icy blue raspberry', 'Ice-cold blue raspberry with a cooling finish.', 229, null, 500, 150, 'Blue raspberry', '#0284c7', 0, 5],
  ['Cherry Bomb 12-pack', 'cherry-bomb-12-pack', '12 × 500 ml – best value', 'Stock up and save. Twelve cans of our signature Cherry Bomb.', 2499, 2988, 6000, 1920, 'Black cherry', '#9f1239', 25, 6],
];

const insert = db.prepare(`INSERT INTO products
  (name, slug, tagline, description, price_cents, compare_at_cents, volume_ml, caffeine_mg, flavor, color, stock, sort_order)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
db.transaction(() => products.forEach((p) => insert.run(...p)))();
console.log(`Added ${products.length} sample products.`);
