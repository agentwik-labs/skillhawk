import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contactBody, CONTACT_TOPICS, CONTACT_LIMITS } from '../src/prerender-contact.js';

const html = contactBody({ b: '../', api: 'https://api.example.test/contact' });

test('contact page: a real form that works without scripts and posts to the configured address', () => {
  assert.match(html, /<form class="receipt ct-form"[^>]* method="post" action="https:\/\/api\.example\.test\/contact"/);
  assert.match(html, /<input id="ct-email" name="email" type="email" required/);
  assert.match(html, new RegExp(`<textarea id="ct-msg" name="message" required minlength="${CONTACT_LIMITS.min}" maxlength="${CONTACT_LIMITS.max}"`));
  assert.match(html, /name="website"[^>]*tabindex="-1"/, 'the trap field is out of the tab order');
  assert.match(html, /id="sent"/);
  assert.match(html, /id="error"/);
  for (const el of ['ct-topic', 'ct-name', 'ct-email', 'ct-msg']) assert.match(html, new RegExp(`<label for="${el}"`), `${el} has a label`);
});

test('contact page: the topics the license server accepts, a pilot among them', () => {
  assert.deepEqual(CONTACT_TOPICS.map(([v]) => v), ['question', 'autopilot', 'teams', 'pilot', 'billing', 'other']);
  for (const [v] of CONTACT_TOPICS) assert.match(html, new RegExp(`<option value="${v}">`));
});

test('contact page speaks as the business: no person is named', () => {
  assert.match(html, /Talk to<\/span><\/span>.*Skillhawk\./s);
  assert.match(html, /help@skillhawk\.ai/);
  const emails = html.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/g) || [];
  for (const e of emails) assert.match(e, /@skillhawk\.ai$/, `only business addresses on the page (${e})`);
});
