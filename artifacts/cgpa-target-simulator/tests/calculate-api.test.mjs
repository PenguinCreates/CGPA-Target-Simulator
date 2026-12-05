import assert from 'node:assert/strict';
import test from 'node:test';

const { default: handler } = await import('../../../api/paystack/calculate.js');

const plan = {
  semesters: [{
    id: 'term-1',
    name: 'Semester 1',
    courses: [{ id: 'course-1', name: 'Biology', creditHours: 3, gradeEarned: 'A' }],
  }],
  scenarioCourses: [],
  gradeScale: { A: 4, 'B+': 3.5, B: 3, 'C+': 2.5, C: 2, 'D+': 1.5, D: 1, F: 0 },
  target: { targetCgpa: 3.6, graduationCredits: 120, remainingSemesters: 4 },
};

async function invoke({ entitlement, body = plan, authorization = 'Bearer valid-token' } = {}) {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  Object.assign(process.env, {
    PAYSTACK_SECRET_KEY: 'test-paystack-secret',
    SUPABASE_URL: 'https://studyline-test.supabase.co',
    SUPABASE_ANON_KEY: 'test-anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-key',
  });
  globalThis.fetch = async (url) => {
    if (String(url).includes('/auth/v1/user')) {
      return new Response(JSON.stringify({
        id: 'user-1',
        email: 'student@example.com',
        email_confirmed_at: '2026-01-01T00:00:00.000Z',
      }), { status: 200 });
    }
    if (String(url).includes('/rest/v1/studyline_entitlements')) {
      return new Response(JSON.stringify(entitlement ? [entitlement] : []), { status: 200 });
    }
    throw new Error(`Unexpected request: ${url}`);
  };
  const response = {
    statusCode: 200,
    headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; },
  };
  try {
    await handler({ method: 'POST', headers: { authorization }, body }, response);
    return response;
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) delete process.env[key];
    }
    Object.assign(process.env, originalEnv);
  }
}

test('calculation endpoint denies requests without a confirmed sign-in', async () => {
  const response = await invoke({ authorization: '' });
  assert.equal(response.statusCode, 401);
  assert.equal(response.headers['Cache-Control'], 'private, no-store, max-age=0');
});

test('calculation endpoint denies accounts without active paid access', async () => {
  const response = await invoke();
  assert.equal(response.statusCode, 403);
  assert.match(response.body.error, /paid access/);
});

test('calculation endpoint denies expired paid access', async () => {
  const response = await invoke({
    entitlement: { active: true, plan_id: 'six_months', expires_at: '2020-01-01T00:00:00.000Z' },
  });
  assert.equal(response.statusCode, 403);
});

test('calculation endpoint returns server-computed results for an entitled user', async () => {
  const response = await invoke({
    entitlement: { active: true, plan_id: 'lifetime', expires_at: null },
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.metrics.currentCumulativeGpa, 4);
  assert.equal(response.body.semesters[0].cgpa, 4);
  assert.equal(response.body.status.kind, 'success');
});

test('calculation endpoint rejects oversized or malformed plans', async () => {
  const response = await invoke({
    entitlement: { active: true, plan_id: 'lifetime', expires_at: null },
    body: { ...plan, semesters: Array.from({ length: 101 }, () => ({ name: '', courses: [] })) },
  });
  assert.equal(response.statusCode, 400);
});
