import { h, fill } from '../lib/dom.js';
import { state, updateSettings, on } from '../lib/store.js';
import { storageSection } from './settingsPanel.js';

// The welcome screen on the first start: the app language, then where the recipes live.
// It has its own <dialog>, so the dialogs of the server login can open on top of it.

const LANGUAGES = [['de', 'Deutsch'], ['en', 'English']];
const STEPS = ['language', 'storage'];

let dialog = null;
let step = 0;

function languageStep() {
  const t = state.t;
  return [
    h('p', {}, t('onboarding.languageText')),
    h('div', { class: 'segmented onboarding-languages', role: 'radiogroup', 'aria-label': t('settings.language') },
      LANGUAGES.map(([lang, label]) => {
        const chosen = state.settings.uiLanguage === lang;
        return h('button', {
          type: 'button',
          role: 'radio',
          class: chosen ? 'active' : '',
          'aria-checked': String(chosen),
          lang,
          autofocus: chosen,
          onclick: () => {
            if (!chosen) updateSettings({ uiLanguage: lang });
          },
        }, label);
      })),
  ];
}

function storageStep() {
  const t = state.t;
  return [
    h('h3', {}, t('onboarding.storageTitle')),
    h('p', {}, t('onboarding.storageText')),
    storageSection(),
  ];
}

function render() {
  const t = state.t;
  const last = step === STEPS.length - 1;
  const focused = document.activeElement;
  const keepFocus = dialog.contains(focused) && focused.getAttribute('role') === 'radio';
  fill(dialog,
    h('p', { class: 'onboarding-step' }, t('onboarding.step', { n: step + 1, total: STEPS.length })),
    h('h2', { id: 'onboardingTitle' }, t('onboarding.title')),
    STEPS[step] === 'language' ? languageStep() : storageStep(),
    h('p', { class: 'hint' }, t('onboarding.later')),
    h('div', { class: 'dialog-buttons' },
      step > 0 ? h('button', { type: 'button', onclick: () => go(step - 1) }, t('onboarding.back')) : null,
      h('button', {
        type: 'button',
        class: 'primary',
        onclick: () => (last ? finish() : go(step + 1)),
      }, t(last ? 'onboarding.done' : 'onboarding.next'))));
  if (keepFocus) dialog.querySelector('[role="radio"].active')?.focus();
}

function go(next) {
  step = next;
  render();
  (dialog.querySelector('[autofocus]') || dialog.querySelector('.dialog-buttons .primary'))?.focus();
}

function finish() {
  if (dialog?.open) dialog.close();
}

// Shows the welcome screen unless it was done before. Resolves once it is closed.
export function showOnboarding() {
  if (state.settings.onboarded) return Promise.resolve();
  dialog = document.getElementById('onboarding');
  step = 0;
  return new Promise((resolve) => {
    // Escape closes it too and skips the rest; what was chosen so far stays.
    dialog.onclose = () => {
      updateSettings({ onboarded: true }, { silent: true });
      resolve();
    };
    render();
    dialog.showModal();
    go(0);
  });
}

on('settings', (patch) => {
  if ('uiLanguage' in patch && dialog?.open) render();
});
