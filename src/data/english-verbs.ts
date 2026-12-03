// base | past | past participle | -ing (leave blank for the standard spelling)
const irregular = `
be|was|been|being
become|became|become
begin|began|begun|beginning
bite|bit|bitten
blow|blew|blown
break|broke|broken
bring|brought|brought
build|built|built
burn|burned|burned
buy|bought|bought
catch|caught|caught
choose|chose|chosen
come|came|come
cost|cost|cost
cut|cut|cut|cutting
dig|dug|dug|digging
do|did|done
draw|drew|drawn
drink|drank|drunk
drive|drove|driven
eat|ate|eaten
fall|fell|fallen
feed|fed|fed
feel|felt|felt
fight|fought|fought
find|found|found
fly|flew|flown
forget|forgot|forgotten|forgetting
forgive|forgave|forgiven
freeze|froze|frozen
get|got|gotten|getting
give|gave|given
go|went|gone
grow|grew|grown
hang|hung|hung
have|had|had
hear|heard|heard
hide|hid|hidden
hit|hit|hit|hitting
hold|held|held
hurt|hurt|hurt
keep|kept|kept
know|knew|known
lay|laid|laid
lead|led|led
leave|left|left
lend|lent|lent
let|let|let|letting
lose|lost|lost
make|made|made
mean|meant|meant
meet|met|met
pay|paid|paid
put|put|put|putting
read|read|read
ride|rode|ridden
ring|rang|rung
rise|rose|risen
run|ran|run|running
say|said|said
see|saw|seen|seeing
sell|sold|sold
send|sent|sent
set|set|set|setting
shake|shook|shaken
shine|shone|shone
shoot|shot|shot
show|showed|shown
shut|shut|shut|shutting
sing|sang|sung
sit|sat|sat|sitting
sleep|slept|slept
speak|spoke|spoken
spend|spent|spent
stand|stood|stood
steal|stole|stolen
stick|stuck|stuck
swim|swam|swum|swimming
take|took|taken
teach|taught|taught
tear|tore|torn
tell|told|told
think|thought|thought
throw|threw|thrown
understand|understood|understood
wake|woke|woken
wear|wore|worn
win|won|won|winning
write|wrote|written
`.trim().split("\n");

const regular = `
accept add agree allow answer appear apply arrive ask bake believe belong call carry change check
clean climb close compare complain complete confirm consider continue cook correct count cover create
cry dance decide deliver describe develop die discuss divide drop edit enjoy enter explain fail fill
finish fix follow guess happen help hope imagine improve include increase invite join jump kill laugh
learn like listen live look love manage miss move need notice offer open order organize pack paint
pass pick play point practice prefer prepare print promise protect pull push rain reach receive remember
repeat reply report rest return review save search seem share shop sign start stay stop study submit suggest
support talk taste test thank touch train travel trust try turn type update use visit wait walk want
wash watch wish work worry
`.trim().split(/\s+/);

const doubled = new Set("drop prefer shop stop submit".split(" "));

function thirdPerson(base: string): string {
  if (base === "have") return "has";
  if (/[bcdfghjklmnpqrstvwxyz]y$/.test(base)) return `${base.slice(0, -1)}ies`;
  return /(?:s|sh|ch|x|z|o)$/.test(base) ? `${base}es` : `${base}s`;
}

function presentParticiple(base: string): string {
  if (base.endsWith("ie")) return `${base.slice(0, -2)}ying`;
  if (doubled.has(base)) return `${base}${base.at(-1)}ing`;
  return `${base.replace(/(?<!e)e$/, "")}ing`;
}

function regularPast(base: string): string {
  if (/[bcdfghjklmnpqrstvwxyz]y$/.test(base)) return `${base.slice(0, -1)}ied`;
  if (doubled.has(base)) return `${base}${base.at(-1)}ed`;
  return base.endsWith("e") ? `${base}d` : `${base}ed`;
}

export const ENGLISH_VERBS = [
  ...irregular.map((line) => {
    const [base = "", past = "", participle = "", ing] = line.split("|");
    return { base, past, participle, ing: ing ?? presentParticiple(base), third: thirdPerson(base) };
  }),
  ...regular.map((base) => {
    const past = regularPast(base);
    return { base, past, participle: past, ing: presentParticiple(base), third: thirdPerson(base) };
  }),
];
