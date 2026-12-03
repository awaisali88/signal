import type { SupabaseClient } from "@supabase/supabase-js";

import { brandFromDomain } from "@/lib/services/directory-domains";

/**
 * Companies found by search are named from their domain (`span-group.com` →
 * "Span-group"), because a raw page <title> is usually a slogan. That label is
 * not what the company calls itself, and contact search quotes it on LinkedIn,
 * where nobody works at "Span-group", only at "SPAN".
 *
 * The real name is almost always somewhere in the page title, a heading or
 * og:site_name. These helpers pick the piece of that text that matches the
 * domain, so a slogan never becomes a company name.
 */

const SEPARATORS = /\s*(?:\||·|•|—|–|:|\s-\s)\s*/;
const LEGAL_SUFFIX =
  /[\s,]+(?:ltd\.?|limited|llc|l\.l\.c\.|inc\.?|incorporated|corp\.?|corporation|plc|llp|gmbh|fz-?llc|fze|pvt\.?|pte\.?)$/i;
const TRAILING_REGION = /\s+(?:uk|uae|usa|us|ksa|gcc|eu)$/i;
const MAX_WORDS = 5;
const MAX_LENGTH = 40;

function compact(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Second-level label of the domain, compacted: `span-group.com` → `spangroup`. */
function domainKey(domain: string): string {
  return compact(domain.split(".")[0] ?? "");
}

function clean(candidate: string): string {
  return candidate
    .replace(/^#+\s*/, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(LEGAL_SUFFIX, "")
    .trim();
}

/** Pieces of free text that could be a company name. */
function candidatesFrom(text: string | null | undefined): string[] {
  if (!text) return [];
  const out: string[] = [];
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  // The first line is a page title ("Bespoke Software … | TulipTech") or an
  // Exa company heading ("# SPAN"); later headings repeat the brand often.
  const scan = [lines[0] ?? "", ...lines.filter((l) => /^#{1,3}\s/.test(l))];
  for (const line of scan) {
    for (const piece of line.split(SEPARATORS)) {
      const c = clean(piece);
      if (!c || c.length > MAX_LENGTH) continue;
      if (c.split(" ").length > MAX_WORDS) continue;
      out.push(c);
    }
  }
  return out;
}

type Match = { name: string; rank: number };

/**
 * Rank how well a candidate names the company behind `key`:
 * 0 – spells the domain exactly ("Dev Dex" ↔ devdex, "TulipTech" ↔ tulip-tech)
 * 1 – the domain adds a word to the name ("SPAN" ↔ span-group, "Weave" ↔ weaveos)
 * 2 – the name adds a word to the domain ("Novaris Technology" ↔ novaristech)
 */
function rankCandidate(candidate: string, key: string): Match | null {
  const c = compact(candidate);
  if (c.length < 3 || key.length < 3) return null;
  if (c === key) return { name: candidate, rank: 0 };
  if (key.startsWith(c)) return { name: candidate, rank: 1 };

  // Longer than the domain: the first word must itself be part of the domain,
  // so "Spanish Lessons" never names span.com.
  const firstWord = compact(candidate.split(" ")[0] ?? "");
  if (c.startsWith(key) && firstWord.length > 0 && key.startsWith(firstWord)) {
    // "MPED UK" → "MPED": a trailing region is not part of the name.
    const withoutRegion = candidate.replace(TRAILING_REGION, "");
    if (withoutRegion !== candidate && compact(withoutRegion).startsWith(key)) {
      return rankCandidate(withoutRegion, key);
    }
    return { name: candidate, rank: 2 };
  }
  return null;
}

/**
 * The company's own name for itself, taken from text about its website, or
 * null when nothing in that text matches the domain.
 *
 * `texts` are tried in order; within the best rank the earliest wins, so put
 * the most trustworthy source (og:site_name) first.
 */
export function companyNameFromText(
  domain: string | null | undefined,
  texts: Array<string | null | undefined>,
): string | null {
  if (!domain) return null;
  const key = domainKey(domain);
  let best: Match | null = null;
  for (const text of texts) {
    for (const candidate of candidatesFrom(text)) {
      const match = rankCandidate(candidate, key);
      if (match && (!best || match.rank < best.rank)) best = match;
    }
  }
  return best?.name ?? null;
}

/** True when the stored name is only the label derived from the domain. */
export function isDomainDerivedName(
  name: string | null | undefined,
  domain: string | null | undefined,
): boolean {
  if (!name || !domain) return false;
  return name === brandFromDomain(domain);
}

export type NamedOrg = {
  id: string;
  name: string;
  domain: string | null;
  description?: string | null;
  enrichment_data?: unknown;
};

/** Text about the org's website, most trustworthy first. */
function orgTexts(org: NamedOrg): Array<string | null | undefined> {
  const website = (
    org.enrichment_data as {
      website?: {
        title?: string | null;
        openGraph?: { site_name?: string | null; title?: string | null } | null;
      };
    } | null
  )?.website;
  return [
    website?.openGraph?.site_name,
    org.description,
    website?.title,
    website?.openGraph?.title,
  ];
}

/**
 * Replace a domain-derived name ("Span-group") with the company's real one
 * ("SPAN") when its description or scraped website says what that is.
 * Returns the name to use; names a person typed or chose are never touched.
 */
export async function repairDomainDerivedName(
  supabase: SupabaseClient,
  org: NamedOrg,
): Promise<string> {
  if (!isDomainDerivedName(org.name, org.domain)) return org.name;
  const real = companyNameFromText(org.domain, orgTexts(org));
  if (!real || real === org.name) return org.name;

  const { error } = await supabase
    .from("organizations")
    .update({ name: real })
    .eq("id", org.id)
    .eq("name", org.name);
  if (error) {
    // Searching with the better name still helps even if saving it failed.
    console.error(
      `[company-name] Could not rename "${org.name}" to "${real}": ${error.message}`,
    );
  }
  return real;
}
