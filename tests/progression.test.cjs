// Run from the repository root: node --test tests/progression.test.cjs
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const { test } = require('node:test');

const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
// Execute the real browser functions without rendering the training UI.
function fn(name) {
  const match = html.match(new RegExp('^function '+name+'\\([^\\n]*', 'm'));
  assert.ok(match, 'Missing function: '+name);
  if (match[0].endsWith('}')) return match[0];
  const end = html.indexOf('\n}', match.index + match[0].length);
  assert.notEqual(end, -1, 'Missing function end: '+name);
  return html.slice(match.index, end + 2);
}
const names = ['fmt', 'sortedIds', 'parseSet', 'recentResults', 'repRange',
  'nearIdx', 'snapW', 'stepW', 'inDeload', 'computeTarget', 'applyWarm', 'matchRepRange'];
const compute = new Function('workouts', 'it', 'dateCtx',
  'const HAVEP=true, DELOAD={}, editingId=null, autoId=null;'+
  'const ladderFor=()=>[20,25,30,35], nk=x=>String(x).replace(".",",");\n'+
  names.map(fn).join('\n')+'\nreturn computeTarget(it,dateCtx);');

function target({ weight=25, sets=3, rir=0, previousRir=0, reps=10, goalRir=2 }={}) {
  const logged = w => w == null ? String(reps) : w + '/' + reps;
  const entry = (count, value) => ({ code: 'TEST', sets: Array(count).fill(logged(weight)),
    plan: { sets: 3 }, rir: value });
  return compute({
    old: {date:'2026-01-01', entries:[entry(3, previousRir)]},
    last: {date:'2026-01-02', entries:[entry(sets, rir)]}
  }, {code:'TEST', sets:3, reps:'10–12', w:weight, rir:goalRir}, '2026-01-03');
}

test('Incomplete weighted exercise holds weight and reps even after two RIR 0 entries', () => {
  const actual = target({sets:1});
  assert.equal(actual.w, 25);
  assert.equal(actual.repsNum, 10);
});
test('Incomplete assisted exercise holds signed assistance even after two RIR 0 entries', () => {
  const actual = target({weight:-25, sets:1});
  assert.equal(actual.w, -25);
  assert.equal(actual.repsNum, 10);
});
test('Incomplete bodyweight exercise holds reps even after two RIR 0 entries', () => {
  assert.equal(target({weight:null, sets:1}).repsNum, 10);
});
test('Two completed RIR 0 exercises still decrease ordinary load one step', () => {
  assert.equal(target().w, 20);
});
test('Two completed assisted RIR 0 exercises increase assistance one step', () => {
  assert.equal(target({weight:-25}).w, -30);
});
test('Two completed bodyweight RIR 0 exercises reduce reps by one', () => {
  assert.equal(target({weight:null}).repsNum, 9);
});
test('Incomplete exercise at target RIR does not increase reps', () => {
  const actual = target({sets:1, rir:2});
  assert.equal(actual.w, 25);
  assert.equal(actual.repsNum, 10);
});
test('Missing RIR holds load and repetitions', () => {
  const actual = target({rir:null});
  assert.equal(actual.w, 25);
  assert.equal(actual.repsNum, 10);
});
test('Completed exercise at target RIR adds at most one rep', () => {
  const actual = target({rir:2});
  assert.equal(actual.w, 25);
  assert.equal(actual.repsNum, 11);
});
test('Completed exercise at upper rep bound moves up one ladder step', () => {
  const actual = target({rir:2,reps:12});
  assert.equal(actual.w, 30);
  assert.equal(actual.repsNum, 10);
});
