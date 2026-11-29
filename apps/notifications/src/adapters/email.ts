import { randomUUID } from "node:crypto";
import { env } from "@finflow/config";
import { createLogger, type FinFlowLogger } from "@finflow/logger";

export type EmailMessage = {
  to: string;
  subject: string;
  body: string;
  notificationId?: string | undefined;
};

export type EmailDelivery = {
  status: "sent_local_log";
  channel: "email";
  mode: "local_log";
  externalProvider: false;
  from: string;
  messageId: string;
  deliveredAt: string;
};

export interface EmailAdapter {
  readonly mode: "local_log";
  send(message: EmailMessage): Promise<EmailDelivery>;
}

/**
 * Honest local email adapter: it writes a structured log entry and reports
 * `sent_local_log`. It does not contact or pretend to have an email provider.
 */
export class LocalEmailAdapter implements EmailAdapter {
  readonly mode = "local_log" as const;

  private readonly logger: FinFlowLogger;

  constructor(logger: FinFlowLogger = createLogger("notifications")) {
    this.logger = logger;
  }

  async send(message: EmailMessage): Promise<EmailDelivery> {
    const deliveredAt = new Date().toISOString();
    const messageId = `local_email_${randomUUID()}`;
    const delivery: EmailDelivery = {
      status: "sent_local_log",
      channel: "email",
      mode: "local_log",
      externalProvider: false,
      from: env.NOTIFICATIONS_FROM,
      messageId,
      deliveredAt,
    };

    this.logger.info(
      {
        channel: "email",
        mode: "local_log",
        externalProvider: false,
        to: message.to,
        subject: message.subject,
        messageId,
        notificationId: message.notificationId,
        deliveredAt,
      },
      "Email logged locally; no external email provider was contacted",
    );

    return delivery;
  }
}

export const localEmailAdapter = new LocalEmailAdapter();
