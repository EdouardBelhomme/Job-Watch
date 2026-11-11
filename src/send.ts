import type { OutgoingMail } from './mail.js';

export type SendResult = { sent: true } | { sent: false; configured: boolean; reason: string };

/** Un seul destinataire, jamais une liste : les offres ne sont pas rediffusées. */
export function parseRecipient(value: string | undefined): string {
  const address = value?.trim() ?? '';
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(address)) {
    throw new Error('MAIL_TO doit contenir une seule adresse mail');
  }
  return address;
}

export async function sendMail(_mail: OutgoingMail): Promise<SendResult> {
  const { GMAIL_USER, GMAIL_APP_PASSWORD, MAIL_TO } = process.env;
  if (!GMAIL_USER || !GMAIL_APP_PASSWORD || !MAIL_TO) {
    return { sent: false, configured: false, reason: 'GMAIL_USER / GMAIL_APP_PASSWORD / MAIL_TO absents' };
  }
  parseRecipient(MAIL_TO);

  // Envoi SMTP Gmail : à brancher ici avec Nodemailer une fois la dépendance validée.
  return { sent: false, configured: true, reason: "transport SMTP pas encore installé (dépendance d'envoi à valider)" };
}
