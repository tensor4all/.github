// Exercise the production github-script, without a checkout or API access.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../.github/workflows/xreview-labels.yml'), 'utf8');
const script = source.split('          script: |\n')[1];
assert.ok(script, 'workflow script exists');
const run = new (Object.getPrototypeOf(async function () {}).constructor)('github', 'context', script);
const head = '0123456789abcdef0123456789abcdef01234567';
const other = head.slice(0, 39) + '8';
const verdict = `Verdict: APPROVE ${head}`;

async function check(name, body, expected, reviews = [], currentHead = head) {
  const checks = [];
  const added = [];
  const removed = [];
  const github = {
    rest: {
      pulls: { get: async () => ({ data: { head: { sha: currentHead } } }), listReviews: 'reviews' },
      issues: {
        listLabelsOnIssue: async () => ({ data: [{ name: 'xreview:requested' }] }),
        listComments: 'comments',
        addLabels: async (args) => added.push(...args.labels),
        removeLabel: async (args) => removed.push(args.name),
      },
      checks: { create: async (args) => checks.push(args) },
    },
    paginate: async (method) => method === 'comments'
      ? (Array.isArray(body) ? body : [{ body, created_at: '2026-01-01T00:00:00Z' }]) : reviews,
  };
  await run(github, { repo: { owner: 'example', repo: 'example' }, payload: { pull_request: { number: 1 } } });
  assert.equal(checks.length, 1, name);
  assert.equal(checks[0].head_sha, currentHead, name);
  assert.equal(checks[0].conclusion, expected ? 'success' : 'failure', name);
  assert.equal(added.includes('xreview:done'), expected, name);
  if (expected) assert.ok(removed.includes('xreview:requested'), name);
  console.log(`PASS ${name}`);
}

(async () => {
  for (const [name, body, expected] of [
    ['current full head', verdict, true],
    ['different full head sharing prefix', `Verdict: APPROVE ${other}`, false],
    ['missing SHA', 'Verdict: APPROVE', false],
    ['backtick fence', `\u0060\u0060\u0060js\n${verdict}\n\u0060\u0060\u0060`, false],
    ['block quote', `> ${verdict}`, false],
    ['lazy block quote', `> Example:\n${verdict}`, false],
    ['multiline inline code', `\u0060example\n${verdict}\n\u0060`, false],
    ['inline code prefix', `\u0060example\u0060${verdict}`, false],
    ['verdict after quote paragraph', `> Example\n\n${verdict}`, true],
    ['approved prose', `This is approved ${head}`, false],
    ['inline verdict prose', `Example: ${verdict}`, false],
    ['inline code', `\u0060${verdict}\u0060`, false],
    ['short SHA', `Verdict: APPROVE ${head.slice(0, 12)}`, false],
    ['SHA in unrelated prose', `Verdict: APPROVE\nHead: ${head}`, false],
    ['tilde fence', `~~~text\n${verdict}\n~~~`, false],
    ['indented fence', `   \u0060\u0060\u0060\n${verdict}`, false],
    ['mismatched fence', `~~~\n\u0060\u0060\u0060\n${verdict}`, false],
    ['shorter closing fence', `~~~~\n~~~\n${verdict}`, false],
    ['longer closing fence', `~~~\nexample\n~~~~\n${verdict}`, true],
    ['inline triple ticks do not open fence', `\u0060\u0060\u0060example\u0060\u0060\u0060\n${verdict}`, true],
    ['bold verdict', `**Verdict**: **APPROVE** ${head}`, true],
    ['uppercase SHA', `Verdict: APPROVE ${head.toUpperCase()}`, true],
  ]) await check(name, body, expected);
  await check('old verdict cannot satisfy later head', verdict, false, [], other);
  await check('native approval remains commit-bound', '', true, [{ commit_id: head, state: 'APPROVED' }]);
  await check('old native approval fails', '', false, [{ commit_id: other, state: 'APPROVED' }]);
  await check('review-body verdict remains commit-bound', '', true, [{ commit_id: head, state: 'COMMENTED', body: 'Verdict: APPROVE' }]);
  await check('existing approval precedence', [
    { body: verdict, created_at: '2026-01-01T00:00:00Z' },
    { body: `Verdict: REJECT ${head}`, created_at: '2026-01-02T00:00:00Z' },
  ], true);
  console.log('PASS all 27 xreview cases');
})().catch((error) => { console.error(error); process.exitCode = 1; });
