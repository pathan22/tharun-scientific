import type { Product } from '../types/store';

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[m][n];
}

export function normalizeSearchText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9.\s/-]/g, ' ')
    .replace(/[/\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactAlphaNum(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function buildSpecsText(specs?: Record<string, string>): string {
  if (!specs) return '';
  return Object.entries(specs)
    .map(([k, v]) => `${k} ${v}`)
    .join(' ');
}

export function scoreProductMatch(product: Product, rawQuery: string): number {
  const q = normalizeSearchText(rawQuery);
  const qCompact = compactAlphaNum(rawQuery);
  if (!q && !qCompact) return 1;

  const skuNorm = normalizeSearchText(product.sku);
  const skuCompact = compactAlphaNum(product.sku);
  const barcodeNorm = normalizeSearchText(product.barcode || '');
  const barcodeCompact = compactAlphaNum(product.barcode || '');
  const nameNorm = normalizeSearchText(product.name);
  const nameCompact = compactAlphaNum(product.name);
  const brandNorm = normalizeSearchText(product.brand);
  const mfgNorm = normalizeSearchText(product.manufacturer || '');
  const catNorm = normalizeSearchText(`${product.categoryName} ${product.categoryId}`);
  const packNorm = normalizeSearchText(product.packagingSize || '');
  const packCompact = compactAlphaNum(product.packagingSize || '');
  const specsNorm = normalizeSearchText(buildSpecsText(product.specifications));
  const chemNorm = normalizeSearchText(product.chemicalFormula || '');
  const casNorm = normalizeSearchText(product.casNumber || '');
  const keywordsNorm = normalizeSearchText((product.keywords || []).join(' '));
  const descNorm = normalizeSearchText(product.description);

  let score = 0;

  if (q) {
    if (barcodeNorm && barcodeNorm === q) score += 150;
    else if (barcodeNorm && barcodeNorm.includes(q)) score += 95;
    if (skuNorm === q) score += 140;
    else if (skuNorm.includes(q)) score += 95;
  }
  if (qCompact.length >= 2) {
    if (barcodeCompact && barcodeCompact === qCompact) score += 150;
    else if (barcodeCompact && barcodeCompact.includes(qCompact)) score += 90;
    if (skuCompact === qCompact) score += 140;
    else if (skuCompact.includes(qCompact)) score += 85;
  }

  if (casNorm && q && casNorm.includes(q)) score += 95;
  if (chemNorm && q && chemNorm.includes(q)) score += 80;

  if (q) {
    if (nameNorm === q) score += 120;
    else if (nameNorm.startsWith(q)) score += 80;
    else if (nameNorm.includes(q)) score += 60;
  }
  if (qCompact.length >= 3 && nameCompact.includes(qCompact)) {
    score += 45;
  }

  if (q && brandNorm.includes(q)) score += 50;
  if (q && mfgNorm.includes(q)) score += 40;
  if (q && catNorm.includes(q)) score += 45;
  if (q && packNorm.includes(q)) score += 35;
  if (qCompact.length >= 2 && packCompact.includes(qCompact)) score += 30;
  if (q && keywordsNorm.includes(q)) score += 40;
  if (q && specsNorm.includes(q)) score += 25;
  if (q && descNorm.includes(q)) score += 20;

  const queryTokens = q.split(' ').filter((t) => t.length >= 1);
  const fullIndex = [
    nameNorm,
    brandNorm,
    mfgNorm,
    skuNorm,
    catNorm,
    packNorm,
    chemNorm,
    casNorm,
    keywordsNorm,
    specsNorm,
    descNorm,
  ]
    .filter(Boolean)
    .join(' ');

  const searchableTokens = Array.from(
    new Set(
      fullIndex
        .split(' ')
        .map((t) => t.trim())
        .filter(Boolean)
    )
  );

  let matchedTokenCount = 0;
  for (const qt of queryTokens) {
    if (qt.length === 1 && queryTokens.length === 1) {
      if (nameNorm.startsWith(qt) || skuNorm.startsWith(qt)) {
        score += 15;
        matchedTokenCount += 1;
      }
      continue;
    }

    let tokenBest = 0;
    for (const st of searchableTokens) {
      if (st === qt) {
        tokenBest = Math.max(tokenBest, 28);
      } else if (qt.length >= 2 && (st.startsWith(qt) || st.includes(qt))) {
        tokenBest = Math.max(tokenBest, 20);
      } else if (qt.length >= 3 && Math.abs(st.length - qt.length) <= 2) {
        const dist = levenshteinDistance(qt, st);
        const maxAllowed = qt.length >= 6 ? 2 : 1;
        if (dist <= maxAllowed) {
          tokenBest = Math.max(tokenBest, 15 - dist * 4);
        }
      }
    }

    if (tokenBest > 0) {
      matchedTokenCount += 1;
      score += tokenBest;
    }
  }

  const trimmedRaw = rawQuery.trim();
  const looksLikeCode = /^[a-z0-9]+([-/.][a-z0-9]+)+$/i.test(trimmedRaw);
  const directPhraseHit =
    (q &&
      (skuNorm.includes(q) ||
        nameNorm.includes(q) ||
        brandNorm.includes(q) ||
        mfgNorm.includes(q) ||
        catNorm.includes(q) ||
        packNorm.includes(q) ||
        casNorm.includes(q) ||
        chemNorm.includes(q) ||
        keywordsNorm.includes(q) ||
        specsNorm.includes(q) ||
        descNorm.includes(q))) ||
    (qCompact.length >= 3 && (skuCompact.includes(qCompact) || nameCompact.includes(qCompact)));

  if (queryTokens.length >= 2 && !directPhraseHit) {
    const requiredTokens = looksLikeCode
      ? queryTokens.length
      : queryTokens.length === 2
      ? 2
      : Math.ceil(queryTokens.length * 0.7);
    if (matchedTokenCount < requiredTokens) {
      return 0;
    }
  }

  if (queryTokens.length >= 2 && matchedTokenCount === queryTokens.length) {
    score += 45;
  }

  return score;
}

export function searchProducts(products: Product[], rawQuery: string): Product[] {
  const q = normalizeSearchText(rawQuery);
  const qCompact = compactAlphaNum(rawQuery);
  if (!q && !qCompact) return products;

  return products
    .map((product) => ({ product, score: scoreProductMatch(product, rawQuery) }))
    .filter((entry) => entry.score >= 7)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.product);
}

const SEARCH_HISTORY_KEY = 'tharun_scientific_search_history_v1';

export function getSearchHistory(): string[] {
  try {
    const raw = localStorage.getItem(SEARCH_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
  } catch {
    return [];
  }
}

export function addSearchHistory(term: string): string[] {
  const clean = term.trim();
  if (!clean) return getSearchHistory();
  try {
    const existing = getSearchHistory().filter(
      (item) => item.toLowerCase() !== clean.toLowerCase()
    );
    const updated = [clean, ...existing].slice(0, 8);
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(updated));
    return updated;
  } catch {
    return [];
  }
}

export function clearSearchHistory(): void {
  try {
    localStorage.removeItem(SEARCH_HISTORY_KEY);
  } catch {
    // Ignore storage errors
  }
}
