/**
 * Outbound mail (F1b): the password-reset code is the game's only
 * email. The mechanism mirrors the Leverine delivery service
 * exactly: SMTP submission to the Pi's local Postfix on
 * 127.0.0.1:25, which DKIM-signs for leverine.dtrh.net and
 * queues/delivers from there. (The sendmail binary is NOT the
 * working path on this box: the service user cannot write
 * Postfix's maildrop queue — postdrop refuses with permission
 * denied, proven live 2026-12-07 — while smtpd submission is
 * what every working Pi service uses.)
 *
 * The SMTP conversation is minimal and dependency-free
 * (node:net): greeting, EHLO, MAIL FROM, RCPT TO, DATA, QUIT.
 * No auth — the listener is localhost-only.
 *
 * Test seam: when KNOB_MAIL_CAPTURE_FILE is set, mail is
 * appended to that file as JSON lines instead of being sent,
 * so tests can read the reset code the way a player's inbox
 * would receive it. The seam is one function — sendMail — and
 * production never sets the variable.
 */
import fs from 'node:fs';
import net from 'node:net';

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
}

const MAIL_FROM =
  process.env.KNOB_MAIL_FROM || 'Knob.io <noreply@leverine.dtrh.net>';
const SMTP_HOST = process.env.KNOB_SMTP_HOST || '127.0.0.1';
const SMTP_PORT = Number(process.env.KNOB_SMTP_PORT) || 25;
const SMTP_TIMEOUT_MS = 15000;

function fromAddress(): string {
  const m = MAIL_FROM.match(/<([^>]+)>/);
  return (m ? m[1] : MAIL_FROM).trim();
}

export async function sendMail(mail: OutgoingMail): Promise<void> {
  const captureFile = process.env.KNOB_MAIL_CAPTURE_FILE;
  if (captureFile) {
    fs.appendFileSync(
      captureFile,
      JSON.stringify({
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        at: new Date().toISOString(),
      }) + '\n',
      'utf-8'
    );
    return;
  }
  // Header safety: recipients are validated upstream; still, no
  // header value may carry a newline into the message.
  const to = mail.to.replace(/[\r\n]/g, '');
  const subject = mail.subject.replace(/[\r\n]/g, '');
  const body = mail.text.replace(/\r\n/g, '\n').replace(/\n\./g, '\n..');
  const message = [
    `From: ${MAIL_FROM}`,
    `To: ${to}`,
    `Subject: ${subject}`,
    'Content-Type: text/plain; charset=utf-8',
    '',
    body,
    '',
  ].join('\r\n');

  await new Promise<void>((resolve, reject) => {
    const socket = net.createConnection(SMTP_PORT, SMTP_HOST);
    let buffer = '';
    let step = 0;
    const steps: Array<{ expect: number; send?: string }> = [
      { expect: 220, send: 'EHLO knob.io' },
      { expect: 250, send: `MAIL FROM:<${fromAddress()}>` },
      { expect: 250, send: `RCPT TO:<${to}>` },
      { expect: 250, send: 'DATA' },
      { expect: 354, send: `${message}.` },
      { expect: 250, send: 'QUIT' },
      { expect: 221 },
    ];
    const fail = (err: Error) => {
      socket.destroy();
      reject(err);
    };
    socket.setTimeout(SMTP_TIMEOUT_MS, () =>
      fail(new Error('SMTP timed out'))
    );
    socket.on('error', fail);
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf-8');
      // A reply is complete at a line "NNN " (continuation lines
      // are "NNN-"); consume one reply per step.
      for (;;) {
        const m = buffer.match(/^(\d{3})([ -])([^\r]*\r\n)/);
        if (!m) return;
        if (m[2] === '-') {
          buffer = buffer.slice(m[0].length);
          continue;
        }
        const code = Number(m[1]);
        const line = buffer.slice(0, buffer.indexOf('\r\n'));
        buffer = buffer.slice(m[0].length);
        const current = steps[step];
        if (!current || code !== current.expect) {
          fail(new Error(`SMTP step ${step}: expected ${current?.expect}, got ${line}`));
          return;
        }
        step += 1;
        if (step >= steps.length) {
          socket.end();
          resolve();
          return;
        }
        const next = steps[step - 1].send;
        if (next) socket.write(`${next}\r\n`);
      }
    });
  });
}
