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
const rulesSha = 'abcdef0123456789abcdef0123456789abcdef01';
const rulesLine = `Rules: tensor4all-agent-rules@${rulesSha}`;
// A review claim (tensor4all-agent-rules#48): one comment, posted before the review and later edited into the verdict.
const claim = `Review in progress at ${head} — Model: example/model — until 2026-01-01T00:30Z`;

const writer = { id: 1, login: 'writer', type: 'User' };
const byWriter = (item) => ({ user: writer, ...item });

async function check(name, body, expected, {
  reviews = [],
  currentHead = head,
  labels = ['xreview:requested'],
  expectRemoved = expected ? ['xreview:requested'] : [],
  expectVerdict = expected ? 'APPROVE' : 'No verdict',
  permission = async () => 'write',
  payload = { pull_request: { number: 1 } },
  onRemoveLabel = null,
  onAddLabels = null,
  onListLabels = null,
  expectAdded = expected,
  expectReport,
  state = 'open',
} = {}) {
  const statuses = [];
  const added = [];
  const removed = [];
  const reports = [];
  const order = [];
  const github = {
    rest: {
      pulls: { get: async () => ({ data: { state, head: { sha: currentHead } } }), listReviews: 'reviews' },
      issues: {
        listLabelsOnIssue: async () => {
          if (onListLabels) await onListLabels();
          return { data: labels.map((l) => ({ name: l })) };
        },
        listComments: 'comments',
        addLabels: async (args) => {
          order.push('addLabels');
          if (onAddLabels) await onAddLabels(args);
          added.push(...args.labels);
        },
        removeLabel: async (args) => {
          order.push('removeLabel');
          if (onRemoveLabel) await onRemoveLabel(args);
          removed.push(args.name);
        },
        createComment: async (args) => { reports.push(args.body); },
        updateComment: async (args) => { reports.push(args.body); },
        deleteComment: async () => {},
      },
      repos: {
        createCommitStatus: async (args) => { order.push('status'); statuses.push(args); },
        getCollaboratorPermissionLevel: async ({ username }) => ({
          data: { permission: await permission(username), user: { id: writer.id } },
        }),
      },
    },
    paginate: async (method) => method === 'comments'
      ? (Array.isArray(body) ? body : [{ body, created_at: '2026-01-01T00:00:00Z' }]).map(byWriter) : reviews.map(byWriter),
  };
  await run(github, { repo: { owner: 'example', repo: 'example' }, payload });
  assert.equal(statuses.length, 1, name);
  assert.equal(statuses[0].sha, currentHead, name);
  assert.equal(statuses[0].context, 'verdict at head', name);
  assert.equal(statuses[0].state, expected ? 'success' : 'failure', name);
  assert.equal(statuses[0].description, `${expectVerdict} at ${currentHead}`, name);
  assert.equal(order[0], 'status', `${name}: status published before label writes`);
  assert.equal(added.includes('xreview:done'), expectAdded, name);
  assert.deepEqual(removed, expectRemoved, name);
  if (expectReport !== undefined) {
    assert.equal(reports.length > 0, expectReport, `${name}: report ${expectReport ? 'present' : 'absent'}`);
    if (expectReport) assert.ok(reports.every((b) => b.includes('Rules: tensor4all-agent-rules@')), `${name}: report names the missing line`);
  }
  console.log(`PASS ${name}`);
}

(async () => {
  const cases = [
    ['current full head', verdict, true],
    ['different full head sharing prefix', `Verdict: APPROVE ${other}`, false],
    ['missing SHA', 'Verdict: APPROVE', false],
    ['backtick fence', `\u0060\u0060\u0060js\n${verdict}\n\u0060\u0060\u0060`, false],
    ['block quote', `> ${verdict}`, false],
    ['lazy block quote', `> Example:\n${verdict}`, false],
    ['blockquote then backtick fence with blank line', `> Example:\n\u0060\u0060\u0060\nhello\n\n${verdict}\n\u0060\u0060\u0060`, false],
    ['blockquote then tilde fence with blank line', `> Example:\n~~~\nhello\n\n${verdict}\n~~~`, false],
    ['fence containing > line before closer followed by verdict', `\u0060\u0060\u0060text\n> some output\n\u0060\u0060\u0060\n\n${verdict}`, true],
    ['multiline inline code', `\u0060example\n${verdict}\n\u0060`, false],
    ['inline code prefix', `\u0060example\u0060${verdict}`, false],
    ['unpaired backtick in earlier paragraph does not swallow verdict', `Note about \u0060typo\n\n${verdict}\n\nSee \u0060foo\u0060`, true],
    ['verdict after quote paragraph', `> Example\n\n${verdict}`, true],
    ['approved prose', `This is approved ${head}`, false],
    ['inline verdict prose', `Example: ${verdict}`, false],
    ['inline code', `\u0060${verdict}\u0060`, false],
    ['short SHA', `Verdict: APPROVE ${head.slice(0, 12)}`, false],
    ['SHA in unrelated prose', `Verdict: APPROVE\nHead: ${head}`, false],
    ['multi-SHA verdict line rejected', `Verdict: APPROVE ${other} (not ${head})`, false],
    ['later verdict line in comment matches current head', `Verdict: CHANGES_REQUESTED ${other}\n${verdict}`, true],
    ['tilde fence', `~~~text\n${verdict}\n~~~`, false],
    ['indented fence', `   \u0060\u0060\u0060\n${verdict}`, false],
    ['mismatched fence', `~~~\n\u0060\u0060\u0060\n${verdict}`, false],
    ['shorter closing fence', `~~~~\n~~~\n${verdict}`, false],
    ['longer closing fence', `~~~\nexample\n~~~~\n${verdict}`, true],
    ['inline triple ticks do not open fence', `\u0060\u0060\u0060example\u0060\u0060\u0060\n${verdict}`, true],
    ['APPROVED means APPROVE', `Verdict: APPROVED at ${head}`, true],
    ['bold APPROVED', `**Verdict: APPROVED** at ${head}`, true],
    ['bold verdict', `**Verdict**: **APPROVE** ${head}`, true],
    ['uppercase SHA', `Verdict: APPROVE ${head.toUpperCase()}`, true],
    ['4-space indented verdict', `    ${verdict}`, false],
    ['missing SHA CHANGES_REQUESTED', 'Verdict: CHANGES_REQUESTED blocking 2', false],
    ['block quote uppercase VERDICT', `> VERDICT: APPROVE ${head}`, false],
    ['fenced uppercase VERDICT', `\u0060\u0060\u0060\nVERDICT: APPROVE ${head}\n\u0060\u0060\u0060`, false],
    ['review claim at head is not a verdict', claim, false],
    ['review claim with an extension line is not a verdict', `${claim}\nProgress: 3 of 5 files read; extended until 2026-01-01T01:00Z`, false],
    ['claim line left above the verdict still counts', `${claim}\n\n${verdict}`, true],
    ['rule missing SHA: APPROVE line with no SHA', 'Verdict: APPROVE', false],
    ['rule missing SHA: CHANGES_REQUESTED line with only a short SHA', `Verdict: CHANGES_REQUESTED ${head.slice(0, 39)}`, false],
    ['rule embedded token: VERDICT line after prose prefix', `Example wording before ${verdict}`, false],
    ['rule embedded token: bare APPROVE token with SHA in prose', `We should APPROVE ${head}`, false],
    ['rule fenced: backtick fence with APPROVE line', `\u0060\u0060\u0060\n${verdict}\n\u0060\u0060\u0060`, false],
    ['rule quoted: indented block quote with APPROVE line', `   > ${verdict}`, false],
    ['rules line present -> no report', `${verdict}\n${rulesLine}`, true, { expectReport: false }],
    ['rules line absent -> report', verdict, true, { expectReport: true }],
    ['rules line only in quote or fence -> report', `> ${rulesLine}\n\n~~~text\n${rulesLine}\n~~~\n\n${verdict}`, true, { expectReport: true }],
  ];
  // A change request at the head removes `xreview:done` and names itself in the status.
  const red = (kind) => ({
    labels: ['xreview:requested', 'xreview:done'],
    expectRemoved: ['xreview:requested', 'xreview:done'],
    expectVerdict: kind,
  });
  for (const [name, body, expected, options] of cases) await check(name, body, expected, options);
  let total = cases.length;
  for (const args of [
    ['old verdict cannot satisfy later head', verdict, false, { currentHead: other }],
    ['PR push publishes failure at the new head without xreview labels', verdict, false, {
      currentHead: other,
      labels: [],
    }],
    // `xreview:done` belongs to the approved head: a push removes it and keeps a pending request.
    ['push after an approval removes done', verdict, false, {
      currentHead: other, labels: ['xreview:done'], expectRemoved: ['xreview:done'],
    }],
    ['push after an approval removes done and keeps requested', verdict, false, {
      currentHead: other, labels: ['xreview:done', 'xreview:requested'], expectRemoved: ['xreview:done'],
    }],
    ['push after a native approval removes done', '', false, {
      currentHead: other, labels: ['xreview:done'], expectRemoved: ['xreview:done'],
      reviews: [{ commit_id: head, state: 'APPROVED', submitted_at: '2026-01-01T00:00:00Z' }],
    }],
    ['push after a change request keeps requested', `Verdict: CHANGES_REQUESTED ${head}`, false, { currentHead: other }],
    ['push with an unreadable label list removes done', verdict, false, {
      currentHead: other, expectRemoved: ['xreview:done'],
      onListLabels: async () => { throw Object.assign(new Error('Label API Error'), { status: 500 }); },
    }],
    ['an approval at the current head keeps done', verdict, true, {
      labels: ['xreview:done'], expectRemoved: ['xreview:requested'],
    }],
    ['comment CHANGES_REQUESTED with blocking count updates labels and status', `Verdict: CHANGES_REQUESTED ${head} blocking 2`, false, {
      labels: ['xreview:requested', 'xreview:done'],
      expectRemoved: ['xreview:requested', 'xreview:done'],
      expectVerdict: 'CHANGES_REQUESTED',
    }],
    ['later REJECT in same comment overrides earlier APPROVE', `${verdict}\nVerdict: REJECT ${head}`, false, {
      labels: ['xreview:requested', 'xreview:done'],
      expectRemoved: ['xreview:requested', 'xreview:done'],
      expectVerdict: 'REJECT',
    }],
    ['native approval remains commit-bound', '', true, { reviews: [{ commit_id: head, state: 'APPROVED' }] }],
    ['old native approval fails', '', false, { reviews: [{ commit_id: other, state: 'APPROVED' }] }],
    ['review-body verdict remains commit-bound', '', true, { reviews: [{ commit_id: head, state: 'COMMENTED', body: 'Verdict: APPROVE' }] }],
    ['commit-bound CHANGES_REQUESTED review without SHA updates labels and status', '', false, {
      reviews: [{ commit_id: head, state: 'COMMENTED', body: 'Verdict: CHANGES_REQUESTED', submitted_at: '2026-01-01T00:00:00Z' }],
      labels: ['xreview:requested', 'xreview:done'],
      expectRemoved: ['xreview:requested', 'xreview:done'],
      expectVerdict: 'CHANGES_REQUESTED',
    }],
    ['native CHANGES_REQUESTED review at head updates labels and status', '', false, {
      reviews: [{ commit_id: head, state: 'CHANGES_REQUESTED', body: '', submitted_at: '2026-01-01T00:00:00Z' }],
      labels: ['xreview:requested', 'xreview:done'],
      expectRemoved: ['xreview:requested', 'xreview:done'],
      expectVerdict: 'CHANGES_REQUESTED',
    }],
    ['stale-commit review mentioning head is ignored', '', false, {
      reviews: [{ commit_id: other, state: 'COMMENTED', body: `Verdict: CHANGES_REQUESTED ${head}`, submitted_at: '2026-01-01T00:00:00Z' }],
      labels: ['xreview:requested', 'xreview:done'],
      expectRemoved: ['xreview:done'],
    }],
    ['dismissed review with Verdict APPROVE body is ignored', '', false, {
      reviews: [{ commit_id: head, state: 'DISMISSED', body: 'Verdict: APPROVE', submitted_at: '2026-01-01T00:00:00Z' }],
    }],
    ['pending review with Verdict APPROVE body is ignored', '', false, {
      reviews: [{ commit_id: head, state: 'PENDING', body: 'Verdict: APPROVE', submitted_at: '2026-01-01T00:00:00Z' }],
    }],
    ['a later review claim does not withdraw an approval at head', [
      { body: verdict, created_at: '2026-01-01T00:00:00Z' },
      { body: claim, created_at: '2026-01-02T00:00:00Z' },
    ], true],
    // The newest verdict at the head decides (tensor4all/tenferro-rs#3320).
    ['APPROVE then CHANGES_REQUESTED', [
      { id: 1, body: verdict, created_at: '2026-01-01T00:00:00Z' },
      { id: 2, body: `Verdict: CHANGES_REQUESTED ${head}`, created_at: '2026-01-02T00:00:00Z' },
    ], false, red('CHANGES_REQUESTED')],
    ['APPROVE then REJECT', [
      { id: 1, body: verdict, created_at: '2026-01-01T00:00:00Z' },
      { id: 2, body: `Verdict: REJECT ${head}`, created_at: '2026-01-02T00:00:00Z' },
    ], false, red('REJECT')],
    ['CHANGES_REQUESTED then APPROVE', [
      { id: 2, body: verdict, created_at: '2026-01-02T00:00:00Z' },
      { id: 1, body: `Verdict: CHANGES_REQUESTED ${head}`, created_at: '2026-01-01T00:00:00Z' },
    ], true],
    ['same second: the higher id decides', [
      { id: 2, body: `Verdict: CHANGES_REQUESTED ${head}`, created_at: '2026-01-01T00:00:00Z' },
      { id: 1, body: verdict, created_at: '2026-01-01T00:00:00Z' },
    ], false, red('CHANGES_REQUESTED')],
    ['approving comment then CHANGES_REQUESTED review', verdict, false, {
      ...red('CHANGES_REQUESTED'),
      reviews: [{ id: 2, commit_id: head, state: 'CHANGES_REQUESTED', submitted_at: '2026-01-02T00:00:00Z' }],
    }],
    ['CHANGES_REQUESTED review then approving comment', [
      { id: 1, body: verdict, created_at: '2026-01-02T00:00:00Z' },
    ], true, { reviews: [{ id: 2, commit_id: head, state: 'CHANGES_REQUESTED', submitted_at: '2026-01-01T00:00:00Z' }] }],
    ['comment and review in the same second fail closed', verdict, false, {
      ...red('CHANGES_REQUESTED'),
      reviews: [{ id: 1, commit_id: head, state: 'CHANGES_REQUESTED', submitted_at: '2026-01-01T00:00:00Z' }],
    }],
  ]) {
    await check(...args);
    total += 1;
  }
  // An approval at the head sets `xreview:done` without any earlier `xreview:` label; nothing else labels such a PR
  // (tensor4all-agent-rules#63).
  const commentEvent = {
    issue: { number: 1, pull_request: { url: 'https://api.github.com/repos/example/example/pulls/1' } },
    comment: { body: verdict },
  };
  const readOnly = async () => { throw Object.assign(new Error('Resource not accessible by integration'), { status: 403 }); };
  for (const args of [
    ['no xreview label: approving comment sets done', verdict, true, { labels: [], payload: commentEvent }],
    ['no xreview label: native approval sets done', '', true, {
      labels: [], reviews: [{ commit_id: head, state: 'APPROVED' }],
    }],
    ['only unrelated labels: approving comment sets done', verdict, true, { labels: ['bug'], payload: commentEvent }],
    ['no xreview label: `xreview:requested` is absent (404) and done is still set', verdict, true, {
      labels: [], payload: commentEvent, expectRemoved: [],
      onRemoveLabel: async () => { throw Object.assign(new Error('Label does not exist'), { status: 404 }); },
    }],
    ['no xreview label: approval of another head sets nothing', verdict, false, { labels: [], currentHead: other }],
    ['no xreview label: change request sets nothing', `Verdict: CHANGES_REQUESTED ${head}`, false, {
      labels: [], payload: commentEvent, expectVerdict: 'CHANGES_REQUESTED',
    }],
    ['no xreview label: approval by a reader sets nothing', verdict, false, { labels: [], permission: async () => 'read' }],
    ['no xreview label: failed permission read sets nothing', verdict, false, {
      labels: [], permission: async () => { throw Object.assign(new Error('Server Error'), { status: 500 }); },
      expectVerdict: 'Permission check failed',
    }],
    ['no xreview label: a token that cannot write labels does not fail the run', verdict, true, {
      labels: [], onRemoveLabel: readOnly, onAddLabels: readOnly, expectRemoved: [], expectAdded: false,
    }],
  ]) {
    await check(...args);
    total += 1;
  }
  // Who may give a verdict. Each author is tried through a comment and through a native review.
  const notFound = async () => { throw Object.assign(new Error('Not Found'), { status: 404 }); };
  const unreadable = async () => { throw Object.assign(new Error('Server Error'), { status: 500 }); };
  const swarm = { id: 366241980, login: 'agent-swarm-shinaoka[bot]', type: 'Bot' };
  const authors = [
    ['outside user', { id: 1, login: 'outsider', type: 'User' }, async () => 'read', false],
    ['read-only org member', { id: 1, login: 'reader', type: 'User' }, async () => 'read', false],
    ['member with write', { id: 1, login: 'writer', type: 'User' }, async () => 'write', true],
    ['swarm App, by actor id', swarm, unreadable, true],
    ['another bot', { id: 1, login: 'other[bot]', type: 'Bot' }, async () => 'none', false],
    ['permission read fails', { id: 1, login: 'writer', type: 'User' }, unreadable, false],
    ['permission read finds no user', { id: 1, login: 'gone', type: 'User' }, notFound, false],
    ['answer is for another account', { id: 2, login: 'writer', type: 'User' }, async () => 'write', false],
    ['the App login without its actor id', { ...swarm, id: 1 }, async () => 'none', false],
  ];
  for (const [who, user, permission, counts] of authors) {
    const failed = permission === unreadable && user !== swarm || permission === notFound || user.id === 2;
    const options = { permission, expectVerdict: counts ? 'APPROVE' : failed ? 'Permission check failed' : 'No verdict',
      expectRemoved: counts ? ['xreview:requested'] : failed ? ['xreview:done'] : [] };
    await check(`${who}: comment`, [{ user, body: verdict, created_at: '2026-01-01T00:00:00Z' }], counts, options);
    await check(`${who}: review`, [], counts, { ...options, reviews: [{ user, commit_id: head, state: 'APPROVED' }] });
    total += 2;
  }
  // An unreadable author must not leave an older approval green.
  await check('a failed permission read blocks another approval', [
    { user: swarm, body: verdict, created_at: '2026-01-01T00:00:00Z' },
    { body: `Verdict: REJECT ${head}`, created_at: '2026-01-02T00:00:00Z' },
  ], false, { permission: unreadable, expectVerdict: 'Permission check failed', expectRemoved: ['xreview:requested', 'xreview:done'] });
  // A verdict that does not count does not override one that does.
  const at = (day, body) => ({ id: day, body, created_at: `2026-01-0${day}T00:00:00Z` });
  for (const [words, kind] of [
    ['REQUEST_CHANGES', 'CHANGES_REQUESTED'],
    ['Request changes', 'CHANGES_REQUESTED'],
    ['changes requested', 'CHANGES_REQUESTED'],
    ['REJECTED', 'REJECT'],
  ]) {
    await check(`later ${words} revokes an approval of the same head`, [
      at(1, verdict), at(2, `Verdict: ${words} at ${head}`),
    ], false, { labels: ['xreview:done'], expectVerdict: kind, expectRemoved: ['xreview:requested', 'xreview:done'] });
  }
  const unrecognized = 'Unrecognized verdict (use APPROVE or CHANGES_REQUESTED)';
  for (const words of ['NEEDS_WORK', 'not APPROVE', 'APPROVE_WITH_NOTES', '']) {
    await check(`unrecognized verdict "${words}" is reported and keeps the request`, `Verdict: ${words} ${head}`, false, {
      expectVerdict: unrecognized, expectRemoved: ['xreview:done'],
    });
  }
  await check('later unrecognized verdict revokes an approval of the same head', [
    at(1, verdict), at(2, `Verdict: NEEDS_WORK at ${head}`),
  ], false, { labels: ['xreview:done'], expectVerdict: unrecognized, expectRemoved: ['xreview:done'] });
  await check('a corrected verdict after an unrecognized one approves', [
    at(1, `Verdict: OK at ${head}`), at(2, verdict),
  ], true);
  await check('unrecognized verdict about another head is ignored', [
    at(1, verdict), at(2, `Verdict: NEEDS_WORK at ${other}`),
  ], true);
  await check('review body: a verdict line in unknown words without the head is ignored', verdict, true, {
    reviews: [{ id: 3, commit_id: head, state: 'COMMENTED', submitted_at: '2026-01-03T00:00:00Z', body: 'Verdict: see the comment above' }],
  });
  await check('review body: REQUEST_CHANGES revokes', verdict, false, {
    labels: ['xreview:done'], expectVerdict: 'CHANGES_REQUESTED', expectRemoved: ['xreview:requested', 'xreview:done'],
    reviews: [{ id: 3, commit_id: head, state: 'COMMENTED', submitted_at: '2026-01-03T00:00:00Z', body: 'Verdict: REQUEST_CHANGES' }],
  });

  await check('a read-only REJECT does not override the App approval', [
    { user: swarm, body: verdict, created_at: '2026-01-01T00:00:00Z' },
    { body: `Verdict: REJECT ${head}`, created_at: '2026-01-02T00:00:00Z' },
  ], true, { permission: async () => 'read' });
  total += 2;
  // A label API error during a permission failure must not suppress the red status.
  let labelRemoveAttempts = 0;
  await check('label API error during permission failure still yields red status', verdict, false, {
    labels: ['xreview:done'],
    permission: unreadable,
    onRemoveLabel: async () => {
      labelRemoveAttempts += 1;
      throw Object.assign(new Error('Label API Error'), { status: 500 });
    },
    expectVerdict: 'Permission check failed',
    expectRemoved: [],
  });
  assert.equal(labelRemoveAttempts, 1, 'label API error path executed');
  // Revoked write access on the sole approver turns the status red on a plain comment event
  // and removes `xreview:done`, in both comment and native-review form.
  const plainComment = {
    issue: { number: 1, pull_request: { url: 'https://api.github.com/repos/example/example/pulls/1' } },
    comment: { body: 'Any update?' },
  };
  const revoked = async () => 'read';
  await check('revoked write access on sole approver turns status red on plain comment: comment', [
    { body: verdict, created_at: '2026-01-01T00:00:00Z' },
    { body: 'Any update?', created_at: '2026-01-02T00:00:00Z' },
  ], false, {
    payload: plainComment,
    labels: ['xreview:done'],
    permission: revoked,
    expectVerdict: 'No verdict',
    expectRemoved: ['xreview:done'],
  });
  await check('revoked write access on sole approver turns status red on plain comment: review', [
    { body: 'Any update?', created_at: '2026-01-02T00:00:00Z' },
  ], false, {
    payload: plainComment,
    labels: ['xreview:done'],
    reviews: [{ commit_id: head, state: 'APPROVED', submitted_at: '2026-01-01T00:00:00Z' }],
    permission: revoked,
    expectVerdict: 'No verdict',
    expectRemoved: ['xreview:done'],
  });
  await check('revoked write access on sole approver without labels turns status red on plain comment: comment', [
    { body: verdict, created_at: '2026-01-01T00:00:00Z' },
    { body: 'Any update?', created_at: '2026-01-02T00:00:00Z' },
  ], false, {
    payload: plainComment,
    labels: [],
    permission: revoked,
    expectVerdict: 'No verdict',
    expectRemoved: [],
  });
  await check('revoked write access on sole approver without labels turns status red on plain comment: review', [
    { body: 'Any update?', created_at: '2026-01-02T00:00:00Z' },
  ], false, {
    payload: plainComment,
    labels: [],
    reviews: [{ commit_id: head, state: 'APPROVED', submitted_at: '2026-01-01T00:00:00Z' }],
    permission: revoked,
    expectVerdict: 'No verdict',
    expectRemoved: [],
  });
  total += 5;
  // A failing label list must not suppress the status; label writes then follow the verdicts alone.
  let labelListAttempts = 0;
  const failList = async () => {
    labelListAttempts += 1;
    throw Object.assign(new Error('Label API Error'), { status: 500 });
  };
  const listFails = { onListLabels: failList };
  await check('label list error still publishes an approval', verdict, true, listFails);
  await check('label list error still publishes a change request',
    `Verdict: CHANGES_REQUESTED ${head}`, false, { ...listFails, ...red('CHANGES_REQUESTED') });
  await check('label list error during permission failure still yields red status', verdict, false, {
    ...listFails, permission: unreadable, expectVerdict: 'Permission check failed', expectRemoved: ['xreview:done'],
  });
  await check('label list error on a plain comment still publishes the status', 'Any update?', false, {
    ...listFails, payload: plainComment, expectRemoved: ['xreview:done'],
  });
  await check('label list error on a plain comment still removes a stale done',
    `Verdict: CHANGES_REQUESTED ${head}`, false, { ...listFails, ...red('CHANGES_REQUESTED'), payload: plainComment });
  await check('label list error with only an excluded verdict removes done', verdict, false, {
    ...listFails, permission: async () => 'read', expectRemoved: ['xreview:done'],
  });
  assert.equal(labelListAttempts, 6, 'label list error path executed');
  // A failing label add must not fail the run either.
  await check('label add error keeps the approval status', verdict, true, {
    onAddLabels: async () => { throw Object.assign(new Error('Label API Error'), { status: 500 }); },
    expectAdded: false,
  });
  total += 7;
  // A closed or merged PR still publishes the status at its head; labels and comments are left as they are.
  await check('closed PR publishes the approval status without changing labels or comments', verdict, true, {
    state: 'closed',
    labels: ['xreview:requested'],
    expectRemoved: [],
    expectAdded: false,
    expectReport: false,
  });
  await check('closed PR publishes a change request status without changing labels or comments',
    `Verdict: CHANGES_REQUESTED ${head}`, false, {
      state: 'closed',
      labels: ['xreview:requested', 'xreview:done'],
      expectRemoved: [],
      expectAdded: false,
      expectReport: false,
      expectVerdict: 'CHANGES_REQUESTED',
    });
  total += 2;
  // A closed or merged PR never changes labels or comments, but still publishes its status.
  for (const [name, merged, payload, expectStatus] of [
    ['comment edited on a merged PR changes no label or comment', true, plainComment, false],
    ['comment edited on a PR closed without merging changes no label or comment', false, plainComment, false],
    ['/xreview-refresh on a merged PR changes no label or comment but publishes the status', true, { ...plainComment, comment: { body: '/xreview-refresh' } }, true],
    ['review event on a merged PR changes no label or comment but publishes the status', true, { pull_request: { number: 1 } }, true],
  ]) {
    const calls = [];
    const record = (group) => new Proxy({}, { get: (_, method) => async () => { calls.push(`${group}.${method}`); return { data: [] }; } });
    const pulls = { get: async () => ({ data: { state: 'closed', merged, head: { sha: head } } }), listReviews: 'reviews' };
    const github = {
      rest: { pulls, issues: record('issues'), repos: record('repos') },
      paginate: async () => { calls.push('paginate'); return []; },
    };
    await run(github, { repo: { owner: 'example', repo: 'example' }, payload });
    const writes = calls.filter((c) => /\.(addLabels|removeLabel|createComment|updateComment|deleteComment)$/.test(c));
    assert.deepEqual(writes, [], `${name}: no label or comment writes`);
    assert.equal(calls.filter((c) => c === 'repos.createCommitStatus').length, expectStatus ? 1 : 0, `${name}: status`);
    console.log(`PASS ${name}`);
    total += 1;
  }
  console.log(`PASS all ${total} xreview cases`);
})().catch((error) => { console.error(error); process.exitCode = 1; });
