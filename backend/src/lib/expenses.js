// Expense categories for the fancy shop, canonical key + labels.
// Nepali words the operator actually says (bhada, chiya, bijuli, talab)
// are accepted on input and normalised to the canonical key, so reports
// never split one kind of kharcha across two spellings.
const EXPENSE_CATEGORIES = [
  { key: 'rent', label: 'Rent', labelNe: 'Bhada', aliases: ['bhada', 'house-rent', 'shop-rent'] },
  { key: 'tea', label: 'Tea / snacks', labelNe: 'Chiya', aliases: ['chiya', 'khaja', 'snacks', 'food'] },
  { key: 'transport', label: 'Transport', labelNe: 'Yatayat', aliases: ['yatayat', 'travel', 'fuel', 'petrol'] },
  { key: 'electricity', label: 'Electricity', labelNe: 'Bijuli', aliases: ['bijuli', 'batti', 'light'] },
  { key: 'salary', label: 'Salary', labelNe: 'Talab', aliases: ['talab', 'wages', 'staff'] },
  { key: 'packaging', label: 'Packaging', labelNe: 'Packaging', aliases: ['packing', 'bag', 'jhola'] },
  { key: 'other', label: 'Other', labelNe: 'Aru', aliases: ['aru', 'misc'] },
];

const CATEGORY_KEYS = EXPENSE_CATEGORIES.map((c) => c.key);
const ALIAS_TO_KEY = new Map();
for (const c of EXPENSE_CATEGORIES) {
  ALIAS_TO_KEY.set(c.key, c.key);
  for (const a of c.aliases) ALIAS_TO_KEY.set(a, c.key);
}

// Returns the canonical category key, or null when unknown.
function normalizeCategory(value) {
  if (typeof value !== 'string') return null;
  return ALIAS_TO_KEY.get(value.trim().toLowerCase()) || null;
}

module.exports = { EXPENSE_CATEGORIES, CATEGORY_KEYS, normalizeCategory };
