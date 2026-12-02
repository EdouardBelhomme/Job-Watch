/** Delivery through Gmail SMTP, with a fake transport: nothing leaves the machine. */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import nodemailer from 'nodemailer';
import { parseRecipient, sendMail } from '../src/mail/send.js';

const ENV_KEYS = ['GMAIL_USER', 'GMAIL_APP_PASSWORD', 'MAIL_TO'] as const;

const OUTGOING = {
  subject: '3 offres – 1 Bordeaux, 2 Stockholm – 1 très pertinente',
  html: '<p>Développeur</p>',
  text: 'Développeur',
};

interface ComposedMessage {
  from: { address: string };
  to: Array<{ address: string }>;
  subject: string;
  html: string;
  text: string;
}

afterEach(() => {
  for (const key of ENV_KEYS) delete process.env[key];
});

test('MAIL_TO holds a single recipient', () => {
  assert.equal(parseRecipient(' me@example.com '), 'me@example.com');
  for (const bad of [
    undefined,
    '',
    'a@example.com, b@example.com',
    'a@example.com;b@example.com',
    'not an address',
  ]) {
    assert.throws(() => parseRecipient(bad), /single email address/, String(bad));
  }
});

/** Nodemailer's JSON transport composes the message without sending anything. */
test('the message goes from GMAIL_USER to MAIL_TO through the transport given', async () => {
  Object.assign(process.env, {
    GMAIL_USER: 'watch@example.com',
    GMAIL_APP_PASSWORD: 'abcd efgh ijkl mnop',
    MAIL_TO: 'me@example.com',
  });
  const composer = nodemailer.createTransport({ jsonTransport: true });
  const sent: Array<{ message: string }> = [];
  const result = await sendMail(OUTGOING, {
    sendMail: async (message) => sent.push(await composer.sendMail(message)),
  });
  assert.deepEqual(result, { sent: true });
  const message = JSON.parse(sent[0]!.message) as ComposedMessage;
  assert.equal(message.from.address, 'watch@example.com');
  assert.deepEqual(
    message.to.map((to) => to.address),
    ['me@example.com'],
  );
  assert.equal(message.subject, OUTGOING.subject);
  assert.equal(message.html, OUTGOING.html);
  assert.equal(message.text, OUTGOING.text);
});

test('an SMTP failure, missing credentials or several recipients give sent: false without throwing', async () => {
  let calls = 0;
  const counting = { sendMail: async () => void calls++ };
  const failing = {
    sendMail: async () =>
      Promise.reject(new Error('Invalid login: 535 Username and Password not accepted')),
  };
  assert.deepEqual(await sendMail(OUTGOING, counting), {
    sent: false,
    reason: 'GMAIL_USER / GMAIL_APP_PASSWORD / MAIL_TO missing',
  });
  Object.assign(process.env, {
    GMAIL_USER: 'watch@example.com',
    GMAIL_APP_PASSWORD: 'secret',
    MAIL_TO: 'a@example.com, b@example.com',
  });
  assert.deepEqual(await sendMail(OUTGOING, counting), {
    sent: false,
    reason: 'MAIL_TO must contain a single email address',
  });
  assert.equal(calls, 0);
  process.env.MAIL_TO = 'me@example.com';
  const failed = await sendMail(OUTGOING, failing);
  assert.equal(failed.sent, false);
  assert.match(failed.sent ? '' : failed.reason, /535/);
});
