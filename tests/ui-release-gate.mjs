import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { controlKeys } from './ui-regression-fixture.mjs';

const directory = resolve(process.env.VISIONQC_UI_RESULTS || 'test-results/ui-release');
mkdirSync(directory, { recursive: true });
const reportPath = resolve(directory, 'playwright.json');
const browser = spawnSync(process.execPath, [
  './node_modules/@playwright/test/cli.js', 'test', '--retries=0', '--reporter=line,json',
  '--output', resolve(directory, 'artifacts'),
], {
  stdio: 'inherit',
  env: { ...process.env, CI: '1', VISIONQC_UI_RELEASE_AUDIT: '1', PLAYWRIGHT_JSON_OUTPUT_FILE: reportPath },
});
if (browser.error) throw browser.error;
const report = JSON.parse(readFileSync(reportPath, 'utf8'));
const documentedControls = new Set();
const productionJs = readFileSync('visionqc-extension.js', 'utf8').split('function installDebugApi()')[0];
for (const attr of controlKeys) {
  const literal = new RegExp('<(?:button|input|select|textarea|a)\\b[^>]*?\\b' + attr + '=["\\x27]([\\w-]+)["\\x27]', 'gi');
  for (const entry of productionJs.matchAll(literal)) documentedControls.add(attr + '=' + entry[1]);
}

const observed = new Map();
const exercised = new Set();
const verified = new Set();
const withoutTooltip = new Map();
const unrecognizedVerification = new Set();
// A verification counts only when the same test also exercised the control with trusted input.
const verifiedWithoutInteraction = new Set();
const missingTestEvidence = [];
const badTests = [];

function merge(suite) {
  for (const spec of suite.specs || []) {
    for (const test of spec.tests || []) {
      const result = test.results.at(-1);
      if (test.expectedStatus !== 'passed' || result?.status !== 'passed') {
        badTests.push(spec.title);
        continue;
      }
      const attachment = result.attachments?.find(item => item.name === 'visionqc-ui-controls');
      if (!attachment) {
        missingTestEvidence.push(spec.title);
        continue;
      }
      const data = JSON.parse(attachment.body ? Buffer.from(attachment.body, 'base64') : readFileSync(attachment.path));
      for (const [key, label] of data.inventory) observed.set(key, label);
      for (const key of data.exercised) exercised.add(key);
      for (const [key, hint] of data.tooltipHints) withoutTooltip.set(key, hint);
      const visibleInTest = new Set(data.inventory.map(([key]) => key));
      const exercisedInTest = new Set(data.exercised);
      for (const annotation of test.annotations || []) {
        if (annotation.type !== 'visionqc-control-verified') continue;
        if (!visibleInTest.has(annotation.description)) unrecognizedVerification.add(spec.title + ': ' + annotation.description);
        else if (!exercisedInTest.has(annotation.description)) verifiedWithoutInteraction.add(spec.title + ': ' + annotation.description);
        else verified.add(annotation.description);
      }
    }
  }
  for (const child of suite.suites || []) merge(child);
}
merge(report);
const all = new Set([...documentedControls, ...observed.keys()]);
const summary = {
  observed: observed.size, exercised: exercised.size, verified: verified.size, required: all.size,
  unobserved: [...documentedControls].filter(key => !observed.has(key)).sort(),
  withoutInteraction: [...all].filter(key => !exercised.has(key) && !verified.has(key)).sort(),
  unverified: [...all].filter(key => !verified.has(key)).sort(),
  missingTooltips: [...withoutTooltip.keys()].sort().map(key => ({
    key, label: observed.get(key) || '', hint: withoutTooltip.get(key),
  })),
  unrecognizedVerification: [...unrecognizedVerification].sort(),
  verifiedWithoutInteraction: [...verifiedWithoutInteraction].sort(),
  badTests, missingTestEvidence,
};
writeFileSync(resolve(directory, 'coverage.json'), JSON.stringify(summary, null, 2) + '\n');
console.log('UI release evidence: ' + resolve(directory, 'coverage.json'));
console.log('Controls: ' + summary.observed + ' observed, ' + summary.exercised + ' exercised, ' +
  summary.unverified.length + ' lack an asserted outcome, ' + summary.missingTooltips.length + ' lack tooltip evidence, ' +
  summary.verifiedWithoutInteraction.length + ' verifications lack an interaction in the same test.');
assert.ok(observed.size && exercised.size, 'No UI evidence was captured.');
if (browser.status !== 0 || badTests.length || missingTestEvidence.length || summary.unverified.length
    || summary.unobserved.length || summary.missingTooltips.length || unrecognizedVerification.size
    || verifiedWithoutInteraction.size) process.exitCode = 1;
