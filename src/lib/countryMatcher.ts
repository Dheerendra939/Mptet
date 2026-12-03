import { COUNTRIES_DATA, CountryData } from '../data/countriesPopulation';

interface MatchEntry {
  term: string;
  country: CountryData;
  isExactOnly: boolean;
  regex: RegExp | null;
}

// Short 2-letter codes that collide with common English words are only matched if the ENTIRE message is that code
const AMBIGUOUS_SHORT_TERMS = new Set([
  'in', 'is', 'it', 'us', 'no', 'to', 'do', 'so', 'go', 'at', 'by', 'my',
  'me', 'am', 'an', 'as', 'be', 'he', 'id', 'la', 'ma', 'mr', 'na', 'ne',
  'ni', 'om', 'pa', 'pe', 're', 'sa', 'se', 'si', 'st', 'td', 'th', 'tr',
  'tv', 'ar', 'de', 'es', 'fr', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl',
  'sv', 'sz', 'tg', 'tl', 'tn', 'tt', 'tw', 'ua', 'ug', 'uy', 'uz', 'va',
  'vc', 've', 'vn', 'vu', 'ws', 'ye', 'za', 'zm', 'zw', 'car', 'can', 'per',
  'col', 'ind', 'bra', 'aus', 'ger', 'ita', 'pan', 'ben', 'arm', 'and', 'cub',
  'dom', 'fin', 'guy', 'jam', 'ken', 'lux', 'mar', 'nic', 'nor', 'pol', 'sen',
  'sur', 'swe', 'tun', 'tur', 'ven', 'oz',
]);

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Precompute lookup tables once at module load
const FLAG_MAP = new Map<string, CountryData>();
const MATCH_ENTRIES: MatchEntry[] = [];

for (const country of COUNTRIES_DATA) {
  if (country.flag) {
    FLAG_MAP.set(country.flag, country);
  }

  const candidateTerms = new Set<string>();
  candidateTerms.add(normalizeText(country.name));
  candidateTerms.add(normalizeText(country.iso2));
  for (const alias of country.aliases) {
    candidateTerms.add(normalizeText(alias));
  }

  for (const term of candidateTerms) {
    if (!term) continue;
    const isExactOnly = term.length <= 2 || AMBIGUOUS_SHORT_TERMS.has(term);
    MATCH_ENTRIES.push({
      term,
      country,
      isExactOnly,
      regex: isExactOnly ? null : new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(term)}(?:$|[^a-z0-9])`, 'i'),
    });
  }
}

// Sort longest terms first so "South Korea" matches before "Korea", "United States" before "States", "DR Congo" before "Congo"
MATCH_ENTRIES.sort((a, b) => b.term.length - a.term.length);

/**
 * Parses a YouTube Live chat comment (or search query) and returns the matched country if found.
 * Supports:
 *  - Country names ("India", "United States", "Brazil", "DR Congo")
 *  - Common aliases & local names ("Bharat", "USA", "UK", "Deutschland", "Nippon", "Brasil", "Pinoy")
 *  - Flag emojis ("🇮🇳", "🇺🇸", "🇯🇵")
 *  - Natural sentences ("Please zoom to Japan!", "I am watching from Nigeria 🇳🇬", "!country Germany")
 */
export function matchCountryFromMessage(rawMessage: string): CountryData | null {
  if (!rawMessage || typeof rawMessage !== 'string') return null;
  const trimmed = rawMessage.trim();
  if (!trimmed) return null;

  // 1. Check flag emojis directly in original string
  for (const [flag, country] of FLAG_MAP.entries()) {
    if (trimmed.includes(flag)) {
      return country;
    }
  }

  // Strip leading command prefix like !country, /zoom, etc.
  const cleaned = normalizeText(trimmed.replace(/^[!/](country|zoom|show|pop|go)\s+/i, ''));
  if (!cleaned) return null;

  // 2. Exact match check (also allows 2-letter codes like "US", "UK", "IN", "PK" when typed alone)
  for (const entry of MATCH_ENTRIES) {
    if (cleaned === entry.term) {
      return entry.country;
    }
  }

  // 3. Word-boundary phrase match inside longer comments (longest term priority)
  for (const entry of MATCH_ENTRIES) {
    if (!entry.isExactOnly && entry.regex && entry.regex.test(cleaned)) {
      return entry.country;
    }
  }

  return null;
}

/**
 * Search helper for manual autocomplete / country explorer dropdown.
 */
export function searchCountries(query: string, limit = 12): CountryData[] {
  const q = normalizeText(query);
  if (!q) return COUNTRIES_DATA.slice(0, limit);

  const scored: Array<{ country: CountryData; score: number }> = [];
  for (const country of COUNTRIES_DATA) {
    const name = normalizeText(country.name);
    const capital = normalizeText(country.capital);
    const iso2 = country.iso2.toLowerCase();

    if (name === q || iso2 === q) {
      scored.push({ country, score: 100 });
    } else if (name.startsWith(q)) {
      scored.push({ country, score: 85 });
    } else if (country.aliases.some((a) => normalizeText(a) === q)) {
      scored.push({ country, score: 80 });
    } else if (name.includes(q)) {
      scored.push({ country, score: 60 });
    } else if (country.aliases.some((a) => normalizeText(a).startsWith(q))) {
      scored.push({ country, score: 50 });
    } else if (capital.startsWith(q)) {
      scored.push({ country, score: 40 });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.country.rank - b.country.rank);
  return scored.slice(0, limit).map((s) => s.country);
}
