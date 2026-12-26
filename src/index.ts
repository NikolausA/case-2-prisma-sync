import express, { Request, Response, NextFunction } from "express";
import { z } from "zod";
import crypto from "crypto";
import { WebhookStatus, Prisma } from "@prisma/client";
import prisma from "./db";

declare global {
  namespace Express {
    interface Request {
      rawBody?: Buffer;
    }
  }
}

const app = express();

app.use(
  express.json({
    verify: (req: Request, _res: Response, buf: Buffer): void => {
      req.rawBody = buf;
    },
  }),
);

/* ------------------------------------------------------------------ */
/* Schemas                                                            */
/* ------------------------------------------------------------------ */

const SyncWebhookSchema = z.object({
  source: z.enum(["amocrm", "bitrix24"]),
  eventType: z.string().min(1),
  eventId: z.string().min(1),
  payload: z.record(z.string(), z.unknown()),
});

/* ------------------------------------------------------------------ */
/* Signature helpers                                                  */
/* ------------------------------------------------------------------ */

function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyAmocrm(
  rawBody: Buffer | undefined,
  signature: string | undefined,
): boolean {
  const secret = process.env.AMOCRM_CLIENT_SECRET;
  if (!secret || !signature || !rawBody) {
    return false;
  }
  const expected = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest("hex");
  return safeCompare(expected, signature);
}

function verifyBitrix24(token: string | undefined): boolean {
  const expected = process.env.BITRIX24_APP_TOKEN;
  if (!expected || !token) {
    return false;
  }
  return safeCompare(expected, token);
}

function getHeaderValue(
  header: string | string[] | undefined,
): string | undefined {
  if (header === undefined) {
    return undefined;
  }
  return Array.isArray(header) ? header[0] : header;
}

/* ------------------------------------------------------------------ */
/* Async webhook processing                                           */
/* ------------------------------------------------------------------ */

async function processWebhook(eventId: number): Promise<void> {
  const event = await prisma.webhookEvent.findUniqueOrThrow({
    where: { id: eventId },
  });

  if (event.source === "amocrm") {
    await processAmoCRM(event.eventType, event.payload);
  } else if (event.source === "bitrix24") {
    await processBitrix24(event.eventType, event.payload);
  }
}

async function linkContacts(
  dealSourceId: string,
  contactRefs: unknown[],
): Promise<void> {
  const deal = await prisma.deal.findUnique({
    where: { sourceId: dealSourceId },
  });
  if (!deal) {
    return;
  }

  for (const ref of contactRefs) {
    if (typeof ref !== "object" || ref === null) {
      continue;
    }
    const contactData = ref as Record<string, unknown>;
    const contactSourceId = String(contactData.id ?? "");
    if (!contactSourceId) {
      continue;
    }

    const contact = await prisma.contact.upsert({
      where: { sourceId: contactSourceId },
      update: {},
      create: {
        sourceId: contactSourceId,
        firstName:
          typeof contactData.name === "string" ? contactData.name : "Contact",
        lastName: undefined,
      },
    });

    await prisma.dealContact.upsert({
      where: {
        dealId_contactId: { dealId: deal.id, contactId: contact.id },
      },
      update: {},
      create: { dealId: deal.id, contactId: contact.id },
    });
  }
}

async function processAmoCRM(
  eventType: string,
  payload: unknown,
): Promise<void> {
  if (typeof payload !== "object" || payload === null) {
    throw new Error("invalid payload");
  }
  const data = payload as Record<string, unknown>;

  if (eventType === "deal.created" || eventType === "deal.updated") {
    const sourceId = String(data.id ?? "");
    const title = String(data.name ?? "");
    const value = typeof data.value === "number" ? data.value : undefined;
    const stage = typeof data.stage_id === "string" ? data.stage_id : undefined;

    await prisma.deal.upsert({
      where: { sourceId },
      update: { title, value, stage },
      create: { sourceId, title, value, stage },
    });

    const contactRefs = Array.isArray(data.contacts) ? data.contacts : [];
    await linkContacts(sourceId, contactRefs);
  }
}

async function processBitrix24(
  eventType: string,
  payload: unknown,
): Promise<void> {
  if (typeof payload !== "object" || payload === null) {
    throw new Error("invalid payload");
  }
  const data = payload as Record<string, unknown>;

  if (eventType === "deal.created" || eventType === "deal.updated") {
    const sourceId = String(data.ID ?? "");
    const title = String(data.TITLE ?? "");
    const value =
      typeof data.OPPORTUNITY === "number" ? data.OPPORTUNITY : undefined;
    const stage = typeof data.STAGE_ID === "string" ? data.STAGE_ID : undefined;

    await prisma.deal.upsert({
      where: { sourceId },
      update: { title, value, stage },
      create: { sourceId, title, value, stage },
    });

    const contactRefs = Array.isArray(data.CONTACT_IDS) ? data.CONTACT_IDS : [];
    await linkContacts(
      sourceId,
      contactRefs.map((id) => ({ id })),
    );
  }
}

/* ------------------------------------------------------------------ */
/* Routes                                                             */
/* ------------------------------------------------------------------ */

app.post(
  "/webhooks/sync",
  (req: Request, res: Response, next: NextFunction): void => {
    const parseResult = SyncWebhookSchema.safeParse(req.body);

    if (!parseResult.success) {
      res
        .status(400)
        .json({ error: "invalid payload", issues: parseResult.error.issues });
      return;
    }

    const { source, eventType, eventId, payload } = parseResult.data;
    const idempotencyKey = `${source}:${eventId}`;

    const signature = getHeaderValue(req.headers["x-signature"]);
    const bitrixToken = getHeaderValue(req.headers["x-bitrix24-token"]);

    let isValid = false;
    if (source === "amocrm") {
      isValid = verifyAmocrm(req.rawBody, signature);
    } else {
      isValid = verifyBitrix24(bitrixToken);
    }

    if (!isValid) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }

    prisma.webhookEvent
      .create({
        data: {
          idempotencyKey,
          source,
          eventType,
          payload: payload as Prisma.InputJsonValue,
          status: WebhookStatus.PENDING,
        },
      })
      .then((event) => {
        // Fast ACK — отвечаем 200 OK сразу, даже если это дубль обработается позже
        res.status(200).json({ ok: true, id: event.id });

        setImmediate(async () => {
          try {
            await processWebhook(event.id);
            await prisma.webhookEvent.update({
              where: { id: event.id },
              data: { status: WebhookStatus.PROCESSED },
            });
          } catch (error) {
            const message =
              error instanceof Error ? error.message : String(error);
            await prisma.webhookEvent.update({
              where: { id: event.id },
              data: { status: WebhookStatus.FAILED, errorMessage: message },
            });
          }
        });
      })
      .catch((error: unknown) => {
        // Дублирующий idempotencyKey — всё равно отдаём 200 OK
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        ) {
          res.status(200).json({ ok: true, duplicate: true });
          return;
        }
        next(error);
      });
  },
);

app.get(
  "/api/events",
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const pageParam = typeof req.query.page === "string" ? req.query.page : "1";
    const page = Math.max(1, parseInt(pageParam, 10));
    const take = 20;
    const skip = (page - 1) * take;

    const source =
      typeof req.query.source === "string" ? req.query.source : undefined;
    const where = source ? { source } : {};

    try {
      const [events, total] = await prisma.$transaction([
        prisma.webhookEvent.findMany({
          where,
          skip,
          take,
          orderBy: { createdAt: "desc" },
        }),
        prisma.webhookEvent.count({ where }),
      ]);

      res.json({
        data: events,
        page,
        take,
        total,
        totalPages: Math.ceil(total / take),
      });
    } catch (error) {
      next(error);
    }
  },
);

app.post(
  "/api/events/:id/retry",
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const id = parseInt(req.params.id, 10);

    if (Number.isNaN(id)) {
      res.status(400).json({ error: "invalid id" });
      return;
    }

    try {
      const event = await prisma.webhookEvent.findUnique({
        where: { id },
      });

      if (!event) {
        res.status(404).json({ error: "not found" });
        return;
      }

      await prisma.webhookEvent.update({
        where: { id },
        data: {
          status: WebhookStatus.PENDING,
          errorMessage: null,
        },
      });

      setImmediate(async () => {
        try {
          await processWebhook(id);
          await prisma.webhookEvent.update({
            where: { id },
            data: { status: WebhookStatus.PROCESSED },
          });
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error);
          await prisma.webhookEvent.update({
            where: { id },
            data: { status: WebhookStatus.FAILED, errorMessage: message },
          });
        }
      });

      res.status(200).json({ ok: true, id });
    } catch (error) {
      next(error);
    }
  },
);

/* ------------------------------------------------------------------ */
/* Error handling                                                     */
/* ------------------------------------------------------------------ */

app.use(
  (err: Error, _req: Request, res: Response, _next: NextFunction): void => {
    console.error(err);
    res.status(500).json({ error: "internal server error" });
  },
);

/* ------------------------------------------------------------------ */
/* Start                                                              */
/* ------------------------------------------------------------------ */

const port = parseInt(process.env.PORT ?? "3000", 10);

app.listen(port, () => {
  console.log(`crm-backend listening on port ${port}`);
});
