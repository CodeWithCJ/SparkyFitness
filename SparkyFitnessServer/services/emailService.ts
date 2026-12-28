import nodemailer from 'nodemailer';
import { ACCOUNT_INVITE_DAYS } from '@workspace/shared';
import type { Transporter } from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport/index.js';
import { log } from '../config/logging.js';
import {
  DEFAULT_EMAIL_LANGUAGE,
  getEmailTemplate,
  type EmailTemplate,
} from './emailTranslations.js';

// Lifetimes the mails tell the user about, the values the texts named before
// they moved into the catalog. The magic link one matches
// magicLink({ expiresIn: 900 }) in auth.ts.
const PASSWORD_RESET_EXPIRES_IN_HOURS = 1;
const MFA_CODE_EXPIRES_IN_MINUTES = 5;
const MAGIC_LINK_EXPIRES_IN_MINUTES = 15;

export interface EmailTransportConfig {
  host?: string;
  port?: number;
  secure?: boolean;
  requireTLS?: boolean;
  auth?: {
    user?: string;
    pass?: string;
  };
}

export function isSmtpConfigured(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return Boolean(
    env.SPARKY_FITNESS_EMAIL_HOST?.trim() &&
    env.SPARKY_FITNESS_EMAIL_USER?.trim() &&
    env.SPARKY_FITNESS_EMAIL_PASS?.trim()
  );
}

export function getEmailTransportConfig(
  env: NodeJS.ProcessEnv = process.env
): EmailTransportConfig {
  const host = env.SPARKY_FITNESS_EMAIL_HOST;
  const user = env.SPARKY_FITNESS_EMAIL_USER;
  const pass = env.SPARKY_FITNESS_EMAIL_PASS;
  const rawPort = env.SPARKY_FITNESS_EMAIL_PORT;
  const rawSecure = env.SPARKY_FITNESS_EMAIL_SECURE;

  const port = rawPort ? parseInt(rawPort, 10) : 587;

  let secure: boolean;
  let requireTLS: boolean | undefined;

  if (rawSecure !== undefined && rawSecure !== '') {
    const isExplicitSecure = rawSecure === 'true';
    if (isExplicitSecure && (port === 587 || port === 25)) {
      // Port 587 (submission) and 25 use explicit TLS via STARTTLS, not direct/implicit TLS.
      // Setting secure: true causes SSL routines:tls_validate_record_header:wrong version number.
      // We set secure: false and requireTLS: true so STARTTLS is enforced without connection errors.
      log(
        'warn',
        `SPARKY_FITNESS_EMAIL_SECURE is set to true on port ${port}. Port ${port} uses STARTTLS rather than implicit SSL/TLS; using secure=false and requireTLS=true.`
      );
      secure = false;
      requireTLS = true;
    } else {
      secure = isExplicitSecure;
    }
  } else {
    // Port 465 uses direct SSL/TLS; other ports (587, 25, 2525, etc.) default to STARTTLS (secure=false)
    secure = port === 465;
  }

  return {
    host,
    port,
    secure,
    requireTLS,
    auth: {
      user,
      pass,
    },
  };
}

let transporter: Transporter = nodemailer.createTransport(
  getEmailTransportConfig() as SMTPTransport.Options
);

export function getTransporter(): Transporter {
  return transporter;
}

export function setTransporter(newTransporter: Transporter): void {
  transporter = newTransporter;
}

export function resetTransporter(env: NodeJS.ProcessEnv = process.env): void {
  transporter = nodemailer.createTransport(
    getEmailTransportConfig(env) as SMTPTransport.Options
  );
}

function isTransporterConfigured(): boolean {
  const options = transporter.options as
    | (SMTPTransport.Options & {
        host?: string;
        auth?: { user?: string; pass?: string };
      })
    | undefined;

  return Boolean(options?.host && options?.auth?.user);
}

function getTransporterDebugInfo(): string {
  const options = transporter.options as
    | (SMTPTransport.Options & {
        host?: string;
        auth?: { user?: string; pass?: string };
      })
    | undefined;

  return `Host=${options?.host ?? 'undefined'}, Port=${options?.port ?? 'undefined'}, Secure=${options?.secure ?? 'undefined'}, User=${options?.auth?.user ? 'configured' : 'not configured'}`;
}

async function sendPasswordResetEmail(
  toEmail: string,
  resetUrl: string,
  language: string = DEFAULT_EMAIL_LANGUAGE
): Promise<boolean> {
  const template = getEmailTemplate('passwordReset', language, {
    resetUrl,
    expiresInHours: String(PASSWORD_RESET_EXPIRES_IN_HOURS),
  });
  log('info', `Attempting to send password reset email to ${toEmail}`);
  log('debug', `Email Transporter Config: ${getTransporterDebugInfo()}`);

  if (!isTransporterConfigured()) {
    log(
      'warn',
      'Email transporter is not fully configured (missing SMTP_HOST or SMTP_USER). Logging email content instead of sending.'
    );
    console.log(`
      ------------------------------------
      PASSWORD RESET EMAIL (NOT SENT - EMAIL SERVICE NOT CONFIGURED)
      To: ${toEmail}
      Subject: ${template.subject}

${template.bodyText}
      ------------------------------------
    `);
    return false;
  }

  try {
    await transporter.sendMail({
      from:
        process.env.SPARKY_FITNESS_EMAIL_FROM || 'noreply@sparkyfitness.com',
      to: toEmail,
      subject: template.subject,
      html: template.bodyHtml,
      text: template.bodyText,
    });
    log('info', `Password reset email successfully sent to ${toEmail}.`);
    return true;
  } catch (error: unknown) {
    log(
      'error',
      `Failed to send password reset email to ${toEmail}. Error details:`,
      error
    );
    if (error && typeof error === 'object' && 'response' in error) {
      log(
        'error',
        `SMTP Response: ${(error as { response: unknown }).response}`
      );
    }
    if (error && typeof error === 'object' && 'responseCode' in error) {
      log(
        'error',
        `SMTP Response Code: ${(error as { responseCode: unknown }).responseCode}`
      );
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to send password reset email: ${message}`, {
      cause: error,
    });
  }
}

async function sendEmailMfaCode(
  toEmail: string,
  code: string,
  language: string = DEFAULT_EMAIL_LANGUAGE
): Promise<boolean> {
  const template = getEmailTemplate('mfaCode', language, {
    code,
    expiresInMinutes: String(MFA_CODE_EXPIRES_IN_MINUTES),
  });
  log('info', `Attempting to send email MFA code to ${toEmail}`);
  log('debug', `Email Transporter Config: ${getTransporterDebugInfo()}`);

  if (!isTransporterConfigured()) {
    log(
      'warn',
      'Email transporter is not fully configured (missing SMTP_HOST or SMTP_USER). Logging email content instead of sending.'
    );
    console.log(`
      ------------------------------------
      EMAIL MFA CODE (NOT SENT - EMAIL SERVICE NOT CONFIGURED)
      To: ${toEmail}
      Subject: ${template.subject}

${template.bodyText}
      ------------------------------------
    `);
    return false;
  }

  try {
    await transporter.sendMail({
      from:
        process.env.SPARKY_FITNESS_EMAIL_FROM || 'noreply@sparkyfitness.com',
      to: toEmail,
      subject: template.subject,
      html: template.bodyHtml,
      text: template.bodyText,
    });
    log('info', `Email MFA code successfully sent to ${toEmail}.`);
    return true;
  } catch (error: unknown) {
    log(
      'error',
      `Failed to send email MFA code to ${toEmail}. Error details:`,
      error
    );
    if (error && typeof error === 'object' && 'response' in error) {
      log(
        'error',
        `SMTP Response: ${(error as { response: unknown }).response}`
      );
    }
    if (error && typeof error === 'object' && 'responseCode' in error) {
      log(
        'error',
        `SMTP Response Code: ${(error as { responseCode: unknown }).responseCode}`,
        {
          cause: error,
        }
      );
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to send email MFA code: ${message}`, {
      cause: error,
    });
  }
}

async function sendMagicLinkEmail(
  toEmail: string,
  magicLinkUrl: string,
  language: string = DEFAULT_EMAIL_LANGUAGE
): Promise<boolean> {
  const template = getEmailTemplate('magicLink', language, {
    magicLinkUrl,
    expiresInMinutes: String(MAGIC_LINK_EXPIRES_IN_MINUTES),
  });
  log('info', `Attempting to send magic link email to ${toEmail}`);
  log('debug', `Email Transporter Config: ${getTransporterDebugInfo()}`);

  if (!isTransporterConfigured()) {
    log(
      'warn',
      'Email transporter is not fully configured (missing SMTP_HOST or SMTP_USER). Logging email content instead of sending.'
    );
    console.log(`
      ------------------------------------
      MAGIC LINK EMAIL (NOT SENT - EMAIL SERVICE NOT CONFIGURED)
      To: ${toEmail}
      Subject: ${template.subject}

${template.bodyText}
      ------------------------------------
    `);
    return false;
  }

  try {
    await transporter.sendMail({
      from:
        process.env.SPARKY_FITNESS_EMAIL_FROM || 'noreply@sparkyfitness.com',
      to: toEmail,
      subject: template.subject,
      html: template.bodyHtml,
      text: template.bodyText,
    });
    log('info', `Magic link email successfully sent to ${toEmail}.`);
    return true;
  } catch (error: unknown) {
    log(
      'error',
      `Failed to send magic link email to ${toEmail}. Error details:`,
      error
    );
    if (error && typeof error === 'object' && 'response' in error) {
      log(
        'error',
        `SMTP Response: ${(error as { response: unknown }).response}`
      );
    }
    if (error && typeof error === 'object' && 'responseCode' in error) {
      log(
        'error',
        `SMTP Response Code: ${(error as { responseCode: unknown }).responseCode}`
      );
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to send magic link email: ${message}`, {
      cause: error,
    });
  }
}

async function sendVerificationEmail(
  toEmail: string,
  verifyUrl: string,
  language: string = DEFAULT_EMAIL_LANGUAGE
): Promise<boolean> {
  const template = getEmailTemplate('emailVerification', language, {
    verifyUrl,
    expiresInMinutes: String(MAGIC_LINK_EXPIRES_IN_MINUTES),
  });
  const subject = template.subject;
  const bodyText = template.bodyText;
  const bodyHtml = template.bodyHtml;

  if (!isTransporterConfigured()) {
    log(
      'warn',
      'Email transporter is not configured. Skipping verification email send.'
    );
    return false;
  }

  try {
    await transporter.sendMail({
      from:
        process.env.SPARKY_FITNESS_EMAIL_FROM || 'noreply@sparkyfitness.com',
      to: toEmail,
      subject,
      html: bodyHtml,
      text: bodyText,
    });
    log('info', `Verification email successfully sent to ${toEmail}.`);
    return true;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    log('error', `Failed to send verification email to ${toEmail}: ${message}`);
    return false;
  }
}

async function sendAccountMail(
  toEmail: string,
  template: EmailTemplate
): Promise<void> {
  if (!isTransporterConfigured()) {
    throw new Error('Email is not set up on this server.');
  }
  await transporter.sendMail({
    from: process.env.SPARKY_FITNESS_EMAIL_FROM || 'noreply@sparkyfitness.com',
    to: toEmail,
    subject: template.subject,
    html: template.bodyHtml,
    text: template.bodyText,
  });
}

export async function sendAccountInviteEmail(
  toEmail: string,
  inviteUrl: string,
  language: string = DEFAULT_EMAIL_LANGUAGE
): Promise<void> {
  await sendAccountMail(
    toEmail,
    getEmailTemplate('accountInvite', language, {
      actionUrl: inviteUrl,
      expiresInDays: String(ACCOUNT_INVITE_DAYS),
    })
  );
}

export async function sendRecoveryStartedEmail(
  toEmail: string,
  contactEmail: string,
  availableDate: string,
  settingsUrl: string,
  language: string = DEFAULT_EMAIL_LANGUAGE
): Promise<void> {
  await sendAccountMail(
    toEmail,
    getEmailTemplate('recoveryStarted', language, {
      actionUrl: settingsUrl,
      contactEmail,
      availableDate,
    })
  );
}

export { sendPasswordResetEmail };
export { sendEmailMfaCode };
export { sendMagicLinkEmail };
export { sendVerificationEmail };
export default {
  sendPasswordResetEmail,
  sendEmailMfaCode,
  sendMagicLinkEmail,
  sendVerificationEmail,
};
