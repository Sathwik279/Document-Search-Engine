import SearchTokenizer from "./tokenizer.js";
import { findPhraseMatches } from "./phrase-matcher.js";
import { formatResults } from "./result-formatter.js";

function getMatchingTerms(index, permutermIndex, queryToken) {
  const wildcardIndex = queryToken.indexOf("*");
  if (wildcardIndex === -1 || wildcardIndex === queryToken.length - 1) {
    const prefix = wildcardIndex === -1
      ? queryToken
      : queryToken.slice(0, wildcardIndex);
    return index.prefixSearch(prefix);
  }

  const left = queryToken.slice(0, wildcardIndex);
  const right = queryToken.slice(wildcardIndex + 1);
  const permutermPrefix = `${right}$${left}`;
  return permutermIndex.prefixSearch(permutermPrefix).map(({ term }) => ({
    key: term,
    postings: index.search(term)
  }));
}

function getQueryTokens(query) {
  const queryTokens = SearchTokenizer.tokenizeQuery(query, { allowWildcards: true });
  const wildcardCount = (query.match(/\*/g) || []).length;
  if (wildcardCount > 1) {
    throw new TypeError("Only one wildcard (*) is supported per query.");
  }
  return queryTokens;
}

function getPageCandidates(candidatesByPage, page) {
  let pageCandidates = candidatesByPage.get(page);
  if (!pageCandidates) {
    pageCandidates = new Map();
    candidatesByPage.set(page, pageCandidates);
  }
  return pageCandidates;
}

function addMatchingTermCandidates(candidatesByPage, matchingTerm) {
  for (const pagePosting of matchingTerm.postings) {
    const pageCandidates = getPageCandidates(candidatesByPage, pagePosting.page);
    for (let postingIndex = 0; postingIndex < pagePosting.positions.length; postingIndex += 1) {
      const position = pagePosting.positions[postingIndex];
      const ordinal = pagePosting.ordinals[postingIndex];
      pageCandidates.set(ordinal, {
        position,
        end: position + matchingTerm.key.length,
        term: matchingTerm.key
      });
    }
  }
}

function collectCandidatesForToken(index, permutermIndex, queryToken) {
  const candidatesByPage = new Map();
  const matchingTerms = getMatchingTerms(index, permutermIndex, queryToken);
  for (const matchingTerm of matchingTerms) {
    addMatchingTermCandidates(candidatesByPage, matchingTerm);
  }
  return candidatesByPage;
}

function collectCandidatesByToken(index, permutermIndex, queryTokens) {
  return queryTokens.map((queryToken) =>
    collectCandidatesForToken(index, permutermIndex, queryToken)
  );
}

export function search(index, permutermIndex, pageTexts, query, options = {}) {
  const queryTokens = getQueryTokens(query);
  if (queryTokens.length === 0) return [];

  const candidatesByToken = collectCandidatesByToken(index, permutermIndex, queryTokens);
  const resultsByPage = findPhraseMatches(candidatesByToken);
  return formatResults(resultsByPage, pageTexts, options);
}
