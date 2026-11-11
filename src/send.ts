import nodemailer from 'nodemailer';
import type { OutgoingMail } from './mail.js';

export type SendResult = { sent: true } | { sent: false; reason: string };

/** Ce dont send.ts a besoin d'un transport Nodemailer ; les tests en fournissent un faux. */
export interface MailTransport {
  sendMail(message: { from: string; to: string; subject: string; html: string; text: string }): Promise<unknown>;
}

/** Un seul destinataire, jamais une liste : les offres ne sont pas rediffusées. */
export function parseRecipient(value: string | undefined): string {
  const address = value?.trim() ?? '';
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(address)) {
    throw new Error('MAIL_TO doit contenir une seule adresse mail');
  }
  return address;
}

/** SMTP Gmail avec mot de passe d'application (validation en deux étapes requise sur le compte). */
function gmailTransport(user: string, appPassword: string): MailTransport {
  return nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    // Google affiche le mot de passe d'application par groupes de quatre lettres : on retire les espaces.
    auth: { user, pass: appPassword.replace(/\s+/g, '') },
    connectionTimeout: 20_000,
    socketTimeout: 30_000,
  });
}

/**
 * Envoie le mail à MAIL_TO. Ne lève jamais d'erreur : l'appelant décide quoi faire d'un échec
 * (ne pas toucher à seen.json, terminer en erreur).
 */
export async function sendMail(mail: OutgoingMail, transport?: MailTransport): Promise<SendResult> {
  const { GMAIL_USER, GMAIL_APP_PASSWORD, MAIL_TO } = process.env;
  if (!GMAIL_USER || !GMAIL_APP_PASSWORD || !MAIL_TO) {
    return { sent: false, reason: 'GMAIL_USER / GMAIL_APP_PASSWORD / MAIL_TO absents' };
  }
  try {
    const to = parseRecipient(MAIL_TO);
    await (transport ?? gmailTransport(GMAIL_USER, GMAIL_APP_PASSWORD)).sendMail({
      from: `job-watch <${GMAIL_USER}>`,
      to,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
    });
    return { sent: true };
  } catch (err) {
    return { sent: false, reason: err instanceof Error ? err.message : String(err) };
  }
}
