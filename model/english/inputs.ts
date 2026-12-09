import { ENGLISH_VERBS } from "../../src/data/english-verbs";
import { COMMON_WORDS, MISSPELLINGS } from "../../src/data/english";
import { FREQUENCY_WORDS } from "../../src/data/english.generated";

const verbs = [...ENGLISH_VERBS.map(verb => Object.values(verb)), ["am", "is", "are", "be", "was", "were", "been", "being"]];
const vocabulary = [...new Set([...COMMON_WORDS, ...FREQUENCY_WORDS, ...Object.values(MISSPELLINGS), ...verbs.flat()])]
  .filter(word => /^[a-z]+$/.test(word)).sort();
console.log(JSON.stringify({ verbs, vocabulary }));
