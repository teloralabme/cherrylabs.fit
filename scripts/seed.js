// Adds the Cherry Labs product range with photos (only if the store has no products yet).
// Usage: npm run seed
//
// Photos live in public/img/products/<slug>.webp and are copied into the uploads folder,
// so they can be replaced or removed from the admin panel like any uploaded image.
const fs = require('fs');
const path = require('path');
const config = require('../src/config');
const { db } = require('../src/db');

const count = db.prepare('SELECT COUNT(*) n FROM products').get().n;
if (count > 0) {
  console.log(`There are already ${count} products – nothing to do.`);
  process.exit(0);
}

const CAN_ML = 473; // 16 fl oz
const TAGS = 'High caffeine · B-vitamins · Zero sugar.';

// [name, slug, tagline, description, price, compare-at, flavour, colour, stock]
// Caffeine is left empty on purpose: fill in the real mg per can in the admin panel.
const products = [
  ['Cherry Bomb', 'cherry-bomb', 'Our signature black-cherry blast',
    `Deep, juicy black cherry with an explosive finish. ${TAGS}`, 249, null, 'Black cherry', '#dc2626', 120],
  ['Cherry Zero', 'cherry-zero', 'All the cherry, zero sugar',
    `The Cherry Bomb flavour you love in a zero-sugar can. ${TAGS}`, 249, null, 'Cherry', '#b91c1c', 90],
  ['Citrus Volt', 'citrus-volt', 'Orange & lemon electricity',
    `A zesty charge of orange and lemon that wakes you right up. ${TAGS}`, 229, null, 'Orange & lemon', '#f59e0b', 80],
  ['Tropic Surge', 'tropic-surge', 'Mango, passion fruit & pineapple',
    `A wave of mango, passion fruit and pineapple – a tropical holiday in a can. ${TAGS}`, 229, 269, 'Tropical', '#f97316', 80],
  ['Blue Frost', 'blue-frost', 'Ice-cold blue raspberry',
    `Icy blue raspberry with a cool, crisp finish. ${TAGS}`, 229, null, 'Blue raspberry', '#38bdf8', 80],
  ['Cherry Bomb 12-pack', 'cherry-bomb-12-pack', '12 × 16 fl oz cans – best value',
    `Stock up and save: twelve 16 fl oz cans of Cherry Bomb. ${TAGS}`, 2499, 2988, 'Black cherry', '#dc2626', 25],
];

const insert = db.prepare(`INSERT INTO products
  (name, slug, tagline, description, price_cents, compare_at_cents, volume_ml, flavor, color, image, stock, sort_order)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

const photoDir = path.join(config.root, 'public', 'img', 'products');

db.transaction(() => {
  products.forEach(([name, slug, tagline, description, price, compareAt, flavor, color, stock], i) => {
    let image = null;
    const photo = path.join(photoDir, `${slug}.webp`);
    if (fs.existsSync(photo)) {
      image = `${slug}.webp`;
      fs.copyFileSync(photo, path.join(config.uploadsDir, image));
    }
    insert.run(name, slug, tagline, description, price, compareAt, CAN_ML, flavor, color, image, stock, i + 1);
  });
})();
console.log(`Added ${products.length} products with photos.`);
