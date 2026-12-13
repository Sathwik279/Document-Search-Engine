export function findPhraseMatches(candidatesByToken) {
  const resultsByPage = new Map();

  for (const [page, firstTokenCandidates] of candidatesByToken[0]) {
    for (const [firstOrdinal, firstOccurrence] of firstTokenCandidates) {
      const phraseTerms = [firstOccurrence.term];
      let lastOccurrence = firstOccurrence;
      let isPhraseMatch = true;

      for (let queryIndex = 1; queryIndex < candidatesByToken.length; queryIndex += 1) {
        const nextOccurrence = candidatesByToken[queryIndex]
          .get(page)
          ?.get(firstOrdinal + queryIndex);
        if (!nextOccurrence) {
          isPhraseMatch = false;
          break;
        }
        phraseTerms.push(nextOccurrence.term);
        lastOccurrence = nextOccurrence;
      }
      if (!isPhraseMatch) continue;

      let pageOccurrences = resultsByPage.get(page);
      if (!pageOccurrences) {
        pageOccurrences = [];
        resultsByPage.set(page, pageOccurrences);
      }
      pageOccurrences.push({
        position: firstOccurrence.position,
        end: lastOccurrence.end,
        terms: phraseTerms
      });
    }
  }

  return resultsByPage;
}
