import { test as playwrightTest, expect } from '@playwright/test';

export { expect };

export const controlsSelector = 'button, input:not([type=hidden]), select, textarea, a[href], [role=button], [role=combobox]';
export const controlKeys = ['data-vq-action', 'data-neuro-action', 'data-neuro-field', 'data-neuro-model-field',
  'data-sim-field', 'data-sim-tool-field', 'data-sim-fallback-field', 'data-sim-judgement-field',
  'data-vq-notification-action', 'data-vq-page', 'data-vq-dropdown-toggle', 'data-history-field',
  'data-vq-header-role'];

// Changes a <select> with trusted keyboard input, as a user does. Playwright's selectOption()
// dispatches synthetic events, which the release audit does not count as an interaction.
export async function selectWithKeyboard(select, value) {
  const { from, to } = await select.evaluate((node, wanted) => ({
    from: node.selectedIndex, to: Array.from(node.options).findIndex(option => option.value === wanted),
  }), value);
  if (to < 0) throw new Error('Option not found: ' + value);
  await select.focus();
  for (let step = 0; step < Math.abs(to - from); step += 1) await select.press(to > from ? 'ArrowDown' : 'ArrowUp');
  await expect(select).toHaveValue(value);
}

// Types an ISO date (YYYY-MM-DD) into <input type=date> segment by segment with trusted keys.
// The segment order follows the OS locale, so each order is tried until the field holds the date.
// Chromium may auto-advance after a full month or day, so each segment is reached from the first one.
export async function typeDateWithKeyboard(input, iso) {
  const [year, month, day] = iso.split('-');
  const { keyboard } = input.page();
  for (const parts of [[year, month, day], [month, day, year], [day, month, year]]) {
    await input.evaluate(node => { node.value = ''; });
    await input.focus();
    for (const [index, part] of parts.entries()) {
      for (const key of ['ArrowLeft', 'ArrowLeft', ...Array(index).fill('ArrowRight')]) await keyboard.press(key);
      await keyboard.type(part);
    }
    if (await input.inputValue() === iso) return;
  }
  throw new Error('Could not type date ' + iso);
}

// Call after asserting the control's visible or persisted effect. The release gate counts a
// control only when the same test also exercised it with trusted user input.
export function verifyUiControls(...keys) {
  for (const key of keys) test.info().annotations.push({ type: 'visionqc-control-verified', description: key });
}

export const test = playwrightTest.extend({
  releaseControlAudit: [async ({ context, baseURL }, use, testInfo) => {
    // Individual test routes take precedence over this default, keeping unrelated
    // native Agent processes and their databases outside the browser suite.
    await context.route('http://127.0.0.1:17891/api/**', route => route.abort());
    if (!process.env.VISIONQC_UI_RELEASE_AUDIT) {
      await use();
      return;
    }
    const inventory = new Map();
    const exercised = new Set();
    const withoutTooltip = new Map();
    await context.exposeBinding('__visionQcUiEvidence', (_source, evidence) => {
      for (const control of evidence.visible) {
        if (!control.unavailable && !inventory.has(control.key)) inventory.set(control.key, control.label);
        if (!control.help) withoutTooltip.set(control.key, control.hint);
      }
      for (const key of evidence.exercised) exercised.add(key);
    });
    await context.addInitScript(({ origin, selector, keys }) => {
      if (location.origin !== origin) return;
      const seen = new Set();
      let scheduled = false;
      const normalize = value => String(value ?? '').replace(/\s+/g, ' ').trim();

      function identity(element) {
        const label = normalize(element.getAttribute('aria-label')
          || Array.from(element.labels || [], item => Array.from(item.childNodes)
            .filter(node => node !== element).map(node => node.textContent).join(' ')).join(' ').trim()
          || element.getAttribute('placeholder') || element.textContent || element.title);
        const attr = keys.find(name => element.hasAttribute(name));
        const secondary = Array.from(element.attributes).find(attribute => attribute.name.startsWith('data-')
          && !['data-vq-tooltip', 'data-vq-tooltip-bound'].includes(attribute.name));
        const thumbnail = element.matches('button.absolute.left-0.right-0:has(img[loading=lazy])');
        const key = thumbnail ? 'classification:select-image' : attr ? attr + '=' + element.getAttribute(attr)
          : element.id ? '#' + element.id : secondary?.name
            || [element.tagName, element.type, label].filter(Boolean).join(':');
        const help = normalize(element.dataset.vqTooltip || element.title
          || Array.from(element.labels || [], item => item.dataset.vqTooltip || item.title).find(Boolean));
        const hint = !help && [element.tagName, element.id, element.querySelector('svg')?.getAttribute('class')]
          .filter(Boolean).join(' ');
        return { key, label, help, hint, unavailable: element.readOnly
          || element.disabled && element.hasAttribute('data-vq-unavailable') };
      }

      function collect() {
        const visible = [];
        for (const element of document.querySelectorAll(selector)) {
          if (!element.getClientRects().length || getComputedStyle(element).visibility !== 'visible') continue;
          const control = identity(element);
          if (!control.key) continue;
          const observation = control.key + ':' + Boolean(control.help);
          if (seen.has(observation)) continue;
          seen.add(observation);
          visible.push(control);
        }
        return visible;
      }

      async function publish(exercised = []) {
        const visible = collect();
        if (visible.length || exercised.length) {
          await window.__visionQcUiEvidence({ visible, exercised }).catch(() => {});
        }
      }

      const schedule = () => {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => {
          scheduled = false;
          void publish();
        });
      };
      const observe = () => {
        new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
        schedule();
      };
      if (document.body) observe();
      else document.addEventListener('DOMContentLoaded', observe, { once: true });

      for (const type of ['click', 'input', 'change', 'keydown']) {
        document.addEventListener(type, event => {
          const control = event.target.closest?.(selector);
          if (!event.isTrusted || !control || control.disabled || control.getAttribute('aria-disabled') === 'true') return;
          const edit = control.matches('input:not([type=button],[type=submit],[type=reset]),select,textarea');
          if (edit && !['input', 'change'].includes(type)) return;
          if (!edit && type !== 'click' && !(type === 'keydown' && ['Enter', ' '].includes(event.key))) return;
          const key = identity(control).key;
          if (key) void publish([key]);
        }, true);
      }
      window.__visionQcFlushUiAudit = () => publish();
    }, { origin: new URL(baseURL).origin, selector: controlsSelector, keys: controlKeys });
    await use();
    for (const page of context.pages()) {
      await page.evaluate(() => window.__visionQcFlushUiAudit?.()).catch(() => {});
    }
    await testInfo.attach('visionqc-ui-controls', {
      body: Buffer.from(JSON.stringify({ inventory: [...inventory], exercised: [...exercised],
        withoutTooltip: [...withoutTooltip.keys()], tooltipHints: [...withoutTooltip] })),
      contentType: 'application/json',
    });
  }, { auto: true }],
});
