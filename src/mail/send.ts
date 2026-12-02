/** Delivery of the digest through Gmail SMTP, with an app password (2-step verification required). */
import nodemailer from 'nodemailer';
import { toErrorMessage } from '../lib/errors.js';
import type { OutgoingMail } from './render.js';

export type SendResult = { sent: true } | { sent: false; reason: string };

/** What sending needs from a Nodemailer transport; tests provide a fake one. */
export interface MailTransport {
  sendMail(message: {
    from: string;
    to: string;
    subject: string;
    html: string;
    text: string;
  }): Promise<unknown>;
}

const SINGLE_ADDRESS = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

/** One recipient, never a list: jobs are not redistributed. */
export function parseRecipient(value: string | undefined): string {
  const address = value?.trim() ?? '';
  if (!SINGLE_ADDRESS.test(address)) throw new Error('MAIL_TO must contain a single email address');
  return address;
}

/** Google shows app passwords in groups of four letters: spaces are removed. */
function createGmailTransport(user: string, appPassword: string): MailTransport {
  return nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user, pass: appPassword.replace(/\s+/g, '') },
    connectionTimeout: 20_000,
    socketTimeout: 30_000,
  });
}

/**
 * Sends the mail to MAIL_TO. Never throws: the caller decides what a failure means (seen.json
 * left unchanged, run ending in error).
 */
export async function sendMail(mail: OutgoingMail, transport?: MailTransport): Promise<SendResult> {
  const { GMAIL_USER, GMAIL_APP_PASSWORD, MAIL_TO } = process.env;
  if (!GMAIL_USER || !GMAIL_APP_PASSWORD || !MAIL_TO) {
    return { sent: false, reason: 'GMAIL_USER / GMAIL_APP_PASSWORD / MAIL_TO missing' };
  }
  try {
    const to = parseRecipient(MAIL_TO);
    const sender = transport ?? createGmailTransport(GMAIL_USER, GMAIL_APP_PASSWORD);
    const { subject, html, text } = mail;
    await sender.sendMail({ from: `job-watch <${GMAIL_USER}>`, to, subject, html, text });
    return { sent: true };
  } catch (error) {
    return { sent: false, reason: toErrorMessage(error) };
  }
}
