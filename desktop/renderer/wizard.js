// Setup and settings window. Talks to the main process only through window.offpeak.call (see preload.cjs).
// All text comes from the main process (src/strings.js) and is set with textContent.
(function () {
  'use strict';
  const STEPS = ['language', 'hub', 'invite', 'providers', 'keys', 'schedule', 'terms', 'test', 'done'];
  const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const root = document.getElementById('app');
  let view = null;
  let busy = false;

  const S = (key, vars) => {
    const text = (view && view.strings && view.strings[key]) || key;
    return text.replace(/\{(\w+)\}/g, (m, name) => (vars && name in vars ? String(vars[name]) : m));
  };

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'text') node.textContent = value;
      else if (key === 'on') for (const [event, fn] of Object.entries(value)) node.addEventListener(event, fn);
      else if (key in node && typeof value !== 'string') node[key] = value;
      else node.setAttribute(key, value === true ? '' : value);
    }
    for (const child of [].concat(children || [])) if (child) node.append(child);
    return node;
  }

  async function call(channel, payload) {
    if (busy) return;
    busy = true;
    render(S('wizard.working'));
    try { view = await window.offpeak.call(channel, payload || {}); }
    catch (err) { view = Object.assign({}, view, { error: 'wizard.error' }); }
    busy = false;
    render();
  }

  const next = step => STEPS[STEPS.indexOf(step) + 1];
  const continueFrom = step => call('wizard:goto', { step: view.complete ? 'done' : next(step) });

  function field(label, input, help) {
    return el('label', { class: 'field' }, [el('span', { text: label }), input, help ? el('small', { text: help }) : null]);
  }
  function actions(buttons) { return el('div', { class: 'actions' }, buttons); }
  function button(text, onClick, primary) {
    return el('button', { type: 'button', class: primary ? 'primary' : '', text, on: { click: onClick }, disabled: busy });
  }
  function back() {
    const i = STEPS.indexOf(view.step);
    if (view.complete) return button(S('wizard.back'), () => call('wizard:goto', { step: 'done' }));
    return i > 0 ? button(S('wizard.back'), () => call('wizard:goto', { step: STEPS[i - 1] })) : null;
  }
  function link(text, href) {
    return href ? el('a', { href, target: '_blank', rel: 'noopener noreferrer', text }) : null;
  }
  function checks(report) {
    if (!report) return null;
    return el('ul', { class: 'checks' }, report.checks.map(c => el('li', { class: c.ok ? 'ok' : 'fail' }, [
      el('strong', { text: (c.ok ? '✓ ' : '✗ ') + c.name + ': ' + (c.ok ? S('providers.ok') : S('providers.fail')) }),
      c.ok ? null : el('p', { text: S(c.help) }),
      c.ok || !c.detail ? null : el('code', { text: c.detail }),
    ])));
  }

  const steps = {
    language() {
      return [el('p', { text: S('language.intro') }), actions([
        button('Slovenčina', () => call('wizard:language', { lang: 'sk' }), view.lang === 'sk'),
        button('English', () => call('wizard:language', { lang: 'en' }), view.lang === 'en'),
      ])];
    },
    hub() {
      const url = el('input', { type: 'url', value: view.hubUrl, required: true, autocomplete: 'off', spellcheck: 'false' });
      const repo = el('input', { type: 'text', value: view.repo, placeholder: 'account/offpeak-tasks', autocomplete: 'off', spellcheck: 'false' });
      return [el('p', { text: S('hub.intro') }), field(S('hub.url'), url), field(S('hub.repo'), repo, S('hub.repoHelp')),
        actions([back(), button(S('wizard.next'), () => {
          const hubUrl = url.value.trim().replace(/\/+$/, ''), slug = repo.value.trim();
          if (!/^https?:\/\/[^/]+$/.test(hubUrl) || !/^[\w.-]+\/[\w.-]+$/.test(slug)) return show('hub.invalid');
          call('wizard:hub', { hubUrl, repo: slug });
        }, true)])];
    },
    invite() {
      const code = el('input', { type: 'password', autocomplete: 'off', spellcheck: 'false' });
      const parts = [el('p', { text: S('invite.intro') })];
      if (view.bearerOnce) {
        parts.push(el('div', { class: 'warning' }, [el('p', { text: S('invite.once', { hubEnv: view.hubEnv }) }),
          el('code', { class: 'secret', text: view.bearerOnce })]));
        // The main process has already moved on; this is the only time the value is shown.
        return parts.concat(actions([button(S('wizard.next'), () => { view = Object.assign({}, view, { bearerOnce: null }); render(); }, true)]));
      }
      if (view.enrolled) parts.push(el('p', { class: 'success', text: S('invite.done') }));
      parts.push(field(S('invite.code'), code), actions([back(),
        view.enrolled ? button(S('wizard.skip'), () => continueFrom('invite')) : null,
        button(S('wizard.next'), () => code.value.trim() && call('wizard:enroll', { code: code.value.trim() }), true)]));
      return parts;
    },
    providers() {
      return [el('p', { text: S('providers.intro') }), checks(view.doctor),
        view.quickstartUrl ? el('p', {}, link(S('providers.guide'), view.quickstartUrl)) : null,
        actions([back(), button(view.doctor ? S('wizard.retry') : S('providers.run'), () => call('wizard:doctor', {}), !view.doctor),
          button(S('wizard.next'), () => continueFrom('providers'), Boolean(view.doctor))])];
    },
    keys() {
      const use = el('input', { type: 'checkbox', checked: view.claude });
      const key = el('input', { type: 'password', autocomplete: 'off', spellcheck: 'false' });
      const parts = [el('p', { text: S('keys.intro') }), el('label', { class: 'check' }, [use, el('span', { text: S('keys.useClaude') })])];
      if (view.keychain === 'unavailable') {
        // No keychain: the key can only come from the seller's own ANTHROPIC_API_KEY variable.
        parts.push(el('p', { class: 'warning', text: S(view.envClaudeKey ? 'keys.fromEnv' : 'keys.unavailable') }));
        return parts.concat(actions([back(), button(S('wizard.save'), () => call('wizard:key', { claude: use.checked ? true : null }), true)]));
      }
      parts.push(field(S('keys.claude'), key, view.hasClaudeKey ? S('keys.saved') : null));
      parts.push(actions([back(), button(S('wizard.save'), () => {
        if (!use.checked) return call('wizard:key', { claude: null });
        const value = key.value.trim();
        if (!value && view.hasClaudeKey) return continueFrom('keys');
        if (!/^[\x21-\x7e]{20,400}$/.test(value)) return show('keys.invalid');
        call('wizard:key', { claude: value });
      }, true)]));
      return parts;
    },
    schedule() {
      const boxes = DAYS.map(day => el('input', { type: 'checkbox', value: day, checked: view.schedule.days.includes(day) }));
      const from = el('input', { type: 'time', value: view.schedule.from });
      const to = el('input', { type: 'time', value: view.schedule.to });
      return [el('p', { text: S('schedule.intro') }),
        el('fieldset', { class: 'days' }, [el('legend', { text: S('schedule.days') }),
          ...boxes.map(box => el('label', { class: 'check' }, [box, el('span', { text: S('day.' + box.value) })]))]),
        el('div', { class: 'row' }, [field(S('schedule.from'), from), field(S('schedule.to'), to)]),
        el('small', { text: S('schedule.overnight') }),
        actions([back(), button(S('wizard.save'), () => {
          const days = boxes.filter(b => b.checked).map(b => b.value);
          if (!days.length || !from.value || from.value === to.value) return show('schedule.invalid');
          call('wizard:schedule', { days, from: from.value, to: to.value });
        }, true)])];
    },
    terms() {
      if (!view.currentTerms) {
        return [el('p', { text: S('terms.intro') }), el('p', { class: 'warning', text: S('terms.unknown') }),
          actions([back(), button(S('wizard.retry'), () => call('wizard:goto', { step: 'terms' }), true)])];
      }
      const accept = el('input', { type: 'checkbox', checked: view.termsVersion === view.currentTerms });
      return [el('p', { text: S('terms.intro') }), el('p', { text: S('terms.version', { version: view.currentTerms }) }),
        el('label', { class: 'check' }, [accept, el('span', { text: S('terms.accept', { version: view.currentTerms }) })]),
        actions([back(), button(S('wizard.next'), () => accept.checked && call('wizard:terms', { version: view.currentTerms, accept: true }), true)])];
    },
    test() {
      const parts = [el('p', { text: S('test.intro') })];
      if (view.probe) parts.push(el('p', { class: view.probe.ok ? 'success' : 'warning', text: S(view.probe.ok ? 'test.ok' : 'test.fail') }), checks(view.probe));
      parts.push(actions([back(), button(S('test.run'), () => call('wizard:probe', {}), !view.probe),
        button(view.probe ? S('wizard.next') : S('wizard.skip'), () => call(view.complete ? 'wizard:goto' : 'wizard:finish',
          view.complete ? { step: 'done' } : {}), Boolean(view.probe))]));
      return parts;
    },
    done() {
      const rows = STEPS.filter(s => s !== 'done').map(step => el('li', {}, [el('span', { text: S('wizard.step.' + step) }),
        button(S('settings.rerun'), () => call('wizard:goto', { step }))]));
      const parts = [el('p', { text: S(view.platform === 'darwin' ? 'done.introMac' : 'done.intro') }), actions([button(S('done.open'), () => call('wizard:finish', {}), true)]),
        el('h2', { text: S('settings.title') }), el('ul', { class: 'settings' }, rows)];
      if (view.loginItem !== null) {
        const box = el('input', { type: 'checkbox', checked: view.loginItem,
          on: { change: () => call('settings:login-item', { enabled: box.checked }) } });
        parts.push(el('label', { class: 'check' }, [box, el('span', { text: S('menu.loginItem') })]));
      }
      parts.push(el('p', {}, [el('span', { text: S('settings.version', { version: view.version }) + ' · ' }),
        view.releasesUrl ? link(S('settings.updates'), view.releasesUrl) : el('span', { text: S('settings.noUpdates') })]),
      actions([button(S('settings.logs'), () => call('settings:open-logs', {}))]));
      return parts;
    },
  };

  function show(key) {
    view = Object.assign({}, view, { error: key });
    render();
  }

  function render(message) {
    root.replaceChildren();
    if (!view) return root.append(el('p', { text: message || '…' }));
    document.documentElement.lang = view.lang;
    document.title = S('wizard.title');
    const current = view.bearerOnce ? 'invite' : view.step;
    const nav = el('ol', { class: 'steps' }, STEPS.map(step => el('li', { class: step === current ? 'current' : '',
      text: S('wizard.step.' + step) })));
    const body = message ? [el('p', { class: 'muted', text: message })] : steps[current]();
    root.append(el('header', {}, [el('h1', { text: view.complete ? S('settings.title') : S('wizard.title') })]), nav,
    el('section', { class: 'step' }, [el('h2', { text: S('wizard.step.' + current) }),
      view.envBearerMismatch ? el('p', { class: 'warning', text: S('invite.replaceEnv', { hubEnv: view.hubEnv }) }) : null,
      view.hubBearerUnreadable || view.claudeKeyUnreadable ? el('p', { class: 'warning', text: S('keys.unreadable') }) : null,
      view.error && !message ? el('p', { class: 'error', role: 'alert', text: S(view.error) }) : null, ...body]));
  }

  render();
  window.offpeak.call('wizard:state', {}).then(v => { view = v; render(); },
    () => { root.replaceChildren(el('p', { class: 'error', text: 'Offpeak' })); });
}());
