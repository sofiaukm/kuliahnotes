// Unit test for the fixed skip rule in app/api/questions/route.ts.
// Run with: node scripts/test-skip-rule.mjs

// Mirrors the constants and functions in the route. If the route
// changes, keep this in sync (the rule is intentionally duplicated
// here because the route is a server-only module).

const SKIP_PREFIXES = [
  "topics covered",
  "outline",
  "agenda",
  "contents",
  "learning outcomes",
];

const TITLE_SLIDE_MAX_WORDS = 15;

function normaliseSlideText(text) {
  return (text ?? "")
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isFixedSkipSlide(idx, text) {
  if (idx === 1) {
    const words = normaliseSlideText(text).split(" ").filter(Boolean);
    return words.length <= TITLE_SLIDE_MAX_WORDS;
  }

  const head = normaliseSlideText(text).slice(0, 40).toLowerCase();

  return SKIP_PREFIXES.some((prefix) => head.includes(prefix));
}

// ================ Test cases ================

const longContentSlide = (
  "Software design and implementation is the stage in the software " +
  "engineering process at which an executable software system is " +
  "developed. Software design and implementation activities are " +
  "invariably interleaved. Software design is a creative activity in " +
  "which you identify software components and their relationships, " +
  "based on a customer's requirements."
);

const cases = [
  {
    name: "Short title slide (user's Chapter 5) -> skip",
    idx: 1,
    text: "Chapter 5 –Implementation Software Engineering Concepts",
    expected: true,
  },
  {
    name: "Module + course-code title slide -> skip",
    idx: 1,
    text: "Class and Object in Java TTTK1233 Object-Oriented Programming",
    expected: true,
  },
  {
    name: "First slide with 40+ words of real content -> do not skip",
    idx: 1,
    text: longContentSlide,
    expected: false,
  },
  {
    name: "Topics covered slide (keyword rule, any position) -> skip",
    idx: 2,
    text: "Topics covered CHAPTER 5 IMPLEMENTATION What is implementation Implementation Concept Implementation issues Open source development",
    expected: true,
  },
  {
    name: "Later content slide -> do not skip",
    idx: 3,
    text: longContentSlide,
    expected: false,
  },
  {
    name: "NBSP inside 'Topics covered' still matches -> skip",
    idx: 2,
    text: "Topics\u00A0covered: Arrays, Linked Lists, Stacks",
    expected: true,
  },
];

let failed = 0;
for (const c of cases) {
  const got = isFixedSkipSlide(c.idx, c.text);
  const pass = got === c.expected;
  if (!pass) failed++;
  console.log(
    `${pass ? "PASS" : "FAIL"} - ${c.name} (got ${got}, want ${c.expected})`
  );
}

console.log(
  failed === 0
    ? `All ${cases.length} cases pass.`
    : `${failed} of ${cases.length} cases FAILED.`
);
process.exit(failed === 0 ? 0 : 1);
