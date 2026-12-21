const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "been", "but", "by",
  "can", "could", "did", "do", "does", "for", "from", "had", "has",
  "have", "he", "her", "here", "him", "his", "how", "i", "if", "in",
  "into", "is", "it", "its", "just", "me", "my", "no", "not", "of",
  "on", "or", "our", "out", "she", "so", "some", "such", "than",
  "that", "the", "their", "them", "then", "there", "these", "they",
  "this", "to", "too", "up", "us", "very", "was", "we", "were",
  "what", "when", "where", "which", "who", "why", "will", "with",
  "would", "you", "your",
]);

function splitCamel(part) {
  return part
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/\s+/)
    .filter(Boolean);
}

export function tokenize(text) {
  if (typeof text !== "string" || text.length === 0) return [];

  const tokens = [];
  const rawSpans = text.match(/[A-Za-z0-9]+(?:[-_./][A-Za-z0-9]+)*|[A-Za-z0-9]+/g);
  if (!rawSpans) return tokens;

  for (const span of rawSpans) {
    const lowerWhole = span.toLowerCase();
    const isCompound = /[-_./]/.test(span) || (/[a-z]/.test(span) && /[A-Z]/.test(span));

    if (isCompound) {
      // Preserve compound identifier whole (for tickets like PROJ-94438 or CamelCase symbols),
      // except multi-segment slash paths where the segments are more useful than the full path string.
      if (!span.includes("/")) {
        tokens.push(lowerWhole);
      }

      const subSpans = span.split(/[-_./]+/).filter(Boolean);
      for (const sub of subSpans) {
        const subLower = sub.toLowerCase();
        const hasCamel = /[a-z]/.test(sub) && /[A-Z]/.test(sub);
        if (hasCamel) {
          if (subLower !== lowerWhole) {
            tokens.push(subLower);
          }
          for (const camelPart of splitCamel(sub)) {
            const p = camelPart.toLowerCase();
            if (p.length >= 2 && !STOPWORDS.has(p)) {
              tokens.push(p);
            }
          }
        } else if (subLower !== lowerWhole && (subLower.length >= 2 || /^\d+$/.test(subLower)) && !STOPWORDS.has(subLower)) {
          tokens.push(subLower);
        }
      }
    } else if ((lowerWhole.length >= 2 || /^\d+$/.test(lowerWhole)) && !STOPWORDS.has(lowerWhole)) {
      tokens.push(lowerWhole);
    }
  }

  return tokens;
}
